import { Worker, parentPort } from 'node:worker_threads'
import type { CardSupply } from '../deck.js'
import { analyze, interrupted, setupFor } from './duel.js'
import type { Analysis, RecordOfMatch } from './duel.js'
import type { Match } from './input.js'
import type { Step } from './scenes.js'

interface Request {
  readonly match: Match
  readonly saved?: RecordOfMatch
}

type Reply =
  | { kind: '確定'; step: Step }
  | { kind: '終了'; analysis: Analysis }
  | { kind: '例外'; message: string }

export function listen(supply: CardSupply) {
  const port = parentPort
  if (!port) throw new Error('ワーカーで起動してください')
  const send = (reply: Reply) => port.postMessage(reply)
  port.on('message', ({ match, saved }: Request) => {
    try {
      const analysis = analyze(supply, match, (step) => send({ kind: '確定', step }), saved)
      send({ kind: '終了', analysis })
    } catch (error) {
      send({ kind: '例外', message: error instanceof Error ? error.message : String(error) })
    }
  })
}

/**
 * エンジンは同期処理なので、停止時にもタイマーが動くよう別スレッドで実行する。
 * 1 試合ずつ依頼し、異常時だけワーカーを入れ替える。確定済みの手は親側に残る。
 */
export class MatchWorker {
  private worker?: Worker

  constructor(private readonly file: string) {}

  async close() {
    const old = this.worker
    this.worker = undefined
    await old?.terminate()
  }

  async run(supply: CardSupply, request: Request) {
    const { match, saved } = request
    const { first } = setupFor(match, supply)
    const steps: Step[] = []
    this.worker ??= new Worker(this.file)
    const worker = this.worker
    const analysis = await new Promise<Analysis>((resolve, reject) => {
      function complete(result: Analysis) {
        cleanup()
        resolve(result)
      }
      function fail(error: Error) {
        cleanup()
        reject(error)
      }
      function onExit(code: number) {
        fail(new Error(`ワーカーが途中で終了しました（${code}）`))
      }
      function onMessage(reply: Reply) {
        switch (reply.kind) {
          case '確定':
            steps.push(reply.step)
            break
          case '終了':
            complete(reply.analysis)
            break
          case '例外':
            fail(new Error(reply.message))
            break
        }
      }
      function cleanup() {
        clearTimeout(timer)
        worker.off('message', onMessage)
        worker.off('error', fail)
        worker.off('exit', onExit)
      }
      // 短い上限で打ち切った記録でも、確定した手順の検査には既定の時間を確保する。
      const timer = setTimeout(() => {
        if (saved) fail(new Error('手順の再生中に時間切れになりました'))
        else complete(interrupted(first, '時間切れ'))
      }, saved ? Math.max(30_000, match.timeoutMs) : match.timeoutMs)
      worker.on('message', onMessage)
      worker.once('error', fail)
      worker.once('exit', onExit)
      try {
        worker.postMessage(request)
      } catch (error) {
        cleanup()
        reject(error)
      }
    }).catch((error: Error) => {
      if (saved) throw error
      console.error(`試合を中断しました: ${error.message}`)
      return interrupted(first, '例外')
    })
    if (analysis.result.actions === null) await this.close()
    const record: RecordOfMatch = { match, steps: saved?.steps ?? steps, result: analysis.result }
    return { record, analysis }
  }
}
