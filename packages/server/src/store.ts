import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type {
  DeckId,
  RecipeKey,
  RecipeListOrder,
  RoomCode,
  ShareId,
  ShareKey,
  ShareVisibility,
  FromClient,
  ToClient,
} from '@revolution/engine'
import type { DeckDraft, OwnedDeck } from './owned-deck.js'
import type { StoredRecipeSummary, StoredShare } from './recipe.js'
import type { DuelRecord, OpenDuel, ParticipantId, StoredDuel } from './room.js'

/**
 * 書いたものが残る置き場（ADR-0018）。
 *
 * **SQL を書くのはここだけである。** 置き場に使っている `node:sqlite` は Node に同梱されている
 * が実験扱いで、形が変わりうる。**触るところを 1 箇所に閉じておけば、変わったときに直す場所が
 * 1 つで済む。** サーバのほかの場所は、この下に何があるかを知らない。
 *
 * 残すのは盤面ではなく、**そこへ至った入力**である（ADR-0018）。デッキとシードと「行動と答えの
 * 並び」があれば、同じ盤面をいつでも作り直せる（ADR-0001、ADR-0008）。決着まで打った 1 本を
 * 最初から作り直すのに 18ms しかかからない。
 */

/**
 * 部屋の合言葉は使い回される。
 *
 * 合言葉が空いているかを見るのは、いま開いている部屋の中だけである（`room.ts` の `unusedCode`）
 * ので、**閉じた対戦と同じ合言葉の部屋が後からできる。** 記録は消さない（ADR-0018）ため、
 * 合言葉を鍵にすると衝突する。**行そのものの番号を鍵にし、合言葉はただの列にする。**
 *
 * 身元は `(発行元, sub)` の組で持つ（ADR-0019）。**発行元を列として持っておけば、2 つ目の
 * ログインの手立てを足したときに既存の行が壊れない。** 席に使う識別子は行の番号のほうで、
 * `sub` をそのまま席に使わないのは、発行元をまたいで同じ文字列が来うるからである。
 *
 * **表示名は NULL を許す**（ADR-0020）。決まりを決める前からいる身元には名前が無く、**「まだ
 * 決めていない」を表せる形でなければならない。** 名前が無い人は、決めるまで何もできない
 * （`serve.ts`）。
 *
 * セッションは合言葉そのものではなく、その要約を鍵にする（`sign-in.ts` の `digest`）。
 * **置き場に残るものは公開できないものとして扱う**（ADR-0018）ので、漏れてもその行から席に
 * 座れないようにしておく。
 *
 * **デッキは身元の持ち物である**（ADR-0021）。持つのはカードを指す識別子の並びだけで、JSON の
 * 配列として 1 列に入れる。**並びは揃えてから入る**（`owned-deck.ts` の `sortCards`）ので、同じ
 * 中身なら同じ文字列になる。対戦の記録（`duels.decks`）はデッキの行を指さずに並びを写し取って
 * いるので、**デッキを消しても記録は壊れない。**
 */
const SCHEMA = `
  create table if not exists duels (
    id integer primary key autoincrement,
    code text not null,
    name text not null,
    seed integer not null,
    first text not null,
    second text not null,
    cpu text,
    decks text not null,
    started_at integer not null,
    closed_at integer,
    format text not null default '構築戦',
    restriction text
  );
  create index if not exists duels_open on duels (code) where closed_at is null;
  create table if not exists steps (
    duel integer not null references duels (id),
    ordinal integer not null,
    action text not null,
    answers text not null,
    primary key (duel, ordinal)
  );
  create table if not exists identities (
    id integer primary key autoincrement,
    issuer text not null,
    subject text not null,
    name text,
    last_deck integer,
    last_cpu_deck integer,
    unique (issuer, subject)
  );
  create table if not exists sessions (
    digest text primary key,
    identity integer not null references identities (id),
    opened_at integer not null
  );
  create table if not exists decks (
    id integer primary key autoincrement,
    owner integer not null references identities (id),
    name text not null,
    description text not null,
    cards text not null,
    updated_at integer not null
  );
  create index if not exists decks_by_owner on decks (owner);

  -- レシピと共有は別の表に分ける（ADR-0022）。レシピは中身と、中身から決まる鍵（recipe.ts の
  -- recipeKeyOf）だけを持つ不変のもので、誰のものでもない。共有は「ある人が、あるレシピを、
  -- ある名前・解説・公開の段階で出したこと」で、レシピ 1 つに共有がいくつもぶら下がる。
  create table if not exists recipes (
    key text primary key,
    cards text not null
  );
  create table if not exists shares (
    id integer primary key autoincrement,
    recipe text not null references recipes (key),
    owner integer not null references identities (id),
    name text not null,
    description text not null,
    -- 共有する時に確かめた規定（ADR-0022）。**レシピ本体には持たせない**——デッキはどのルールで
    -- 組んだかを持たない決まり（ADR-0021）を、共有でも崩さない。あとから規定が変わっても、
    -- ここは書き換えない（確かめ直すのは席に着く時である）。
    format text not null,
    restriction text,
    visibility text not null,
    shared_at integer not null,
    -- 取り消した時刻。取り消していなければ null。**行は消さない**——取り消した人の一覧にだけ、
    -- 取り消されたものとして残り続ける。
    revoked_at integer
  );
  create index if not exists shares_by_recipe on shares (recipe);
  create index if not exists shares_by_owner on shares (owner);
  -- コピーされた回数を数えるための記録（ADR-0022）。**レシピ単位で数える**——どの共有から
  -- コピーされたかは数えない。1 行 1 コピーで、集計はここを数えるだけで済ませる。
  create table if not exists recipe_copies (
    recipe text not null references recipes (key),
    copied_at integer not null
  );
  create index if not exists recipe_copies_by_recipe on recipe_copies (recipe);

  -- ログイン済みの人が対戦サーバに繋いだ記録（#350）。1 行 1 接続で、持つのは「どの身元が、
  -- いつ」だけ。IP アドレスも端末の情報も持たない。表ごと新しく足すので、すでにある表と
  -- 中身には触れない（create table if not exists が、動いている置き場にもそのまま通る）。
  -- sessions の opened_at はログインし直すと置き換わるので、接続の記録には使えない。
  -- identity に identities への外部キーを付けないのは、記録だからである。アカウントを消す
  -- ことになっても、繋いだ記録は残す。
  -- サーバはここへ書くだけで、数えない。日ごとの人数と回数を数える SQL は README にある。
  create table if not exists connections (
    id integer primary key autoincrement,
    identity integer not null,
    connected_at integer not null
  );
  create index if not exists connections_by_time on connections (connected_at);

  -- 画面の好み（ADR-0083）。ログインした人 1 人につき 1 行。行が無ければ、まだ何も保存して
  -- いないので、既定の値（演出を表示する、「決意」は聞かない）として扱う。表ごと新しく追加する
  -- ので、すでにある表と中身には触れず、この表を知らない古いサーバに戻しても、表が残るだけで動く。
  -- 後から増えた項目の列は、addMissingColumns が追加する。
  create table if not exists screen_preferences (
    identity integer primary key references identities (id),
    skip_animations integer not null
  );
`

/**
 * 読み出した 1 行から 1 つの列を取り出す。
 *
 * **置き場から来るものは、型としては何でもありうる。** ここが外の値が入ってくる境目なので、
 * 黙って信じずに読み方を書く。**違うものが入っていたらその場で落とす**——読めない記録を持った
 * まま進むと、どこで壊れたかが分からなくなる。
 */
type Row = Record<string, unknown>

function text(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`${key} が文字列ではない: ${String(value)}`)

  return value
}

function maybeText(row: Row, key: string): string | undefined {
  const value = row[key]
  return value === null || value === undefined ? undefined : text(row, key)
}

function maybeInt(row: Row, key: string): number | undefined {
  const value = row[key]
  return value === null || value === undefined ? undefined : int(row, key)
}

/** JSON の列が読めなかったこと（`json`）。メッセージがそのまま捨てる理由になる。 */
class UnreadableColumn extends Error {}

/**
 * JSON の列を読む。読めなければ `UnreadableColumn` を投げる（#342）。
 *
 * 理由は列の名前までにして、読めなかった文字列を入れない。理由はログに出るので、文字列を
 * 入れると、カードの識別子などの対戦の中身がログに混ざりうる。
 */
function json(row: Row, key: string, where = key): unknown {
  const value = text(row, key)
  try {
    return JSON.parse(value)
  } catch {
    throw new UnreadableColumn(`記録が読めない: ${where}`)
  }
}

function int(row: Row, key: string): number {
  const value = row[key]
  // `node:sqlite` は大きい整数を bigint で返すことがある。行番号もシードもここでは数として扱う。
  if (typeof value === 'bigint') return Number(value)
  if (typeof value !== 'number') throw new Error(`${key} が数ではない: ${String(value)}`)

  return value
}

/**
 * 身元の行番号と、席に使う識別子の行き来（ADR-0019）。
 *
 * **席に使うのは行番号である。** `sub` をそのまま使わないのは、発行元をまたいで同じ文字列が
 * 来うるからで、`(発行元, sub)` を繋げた文字列にしないのは、記録（`duels`）に発行元まで
 * 書き込むことになるからである。
 *
 * 読み替えをここだけに置いているのは、**2 つの列（`sessions.identity` と `duels.first`）が
 * 同じものを別の型で持っている**ためである。片方を直してもう片方を忘れる形にしない。
 */
function seatedAs(id: number): ParticipantId {
  return String(id)
}

function identityOf(participant: ParticipantId): number {
  const id = Number(participant)
  if (!Number.isInteger(id)) throw new Error(`身元の識別子ではありません: ${participant}`)

  return id
}

/**
 * デッキを指す識別子から行番号を引く。**知らない形なら `undefined`。**
 *
 * 身元と違って投げない。デッキの識別子は画面から送られてくるもので、読めないものが来ても
 * それは「そのデッキは無い」と同じである。
 */
function deckRowOf(deck: DeckId): number | undefined {
  const row = Number(deck)
  return Number.isSafeInteger(row) && row > 0 && String(row) === deck ? row : undefined
}

/** 共有を指す識別子から行番号を引く。**`deckRowOf` と同じ考え方**——知らない形なら `undefined`。 */
function shareRowOf(share: ShareId): number | undefined {
  const row = Number(share)
  return Number.isSafeInteger(row) && row > 0 && String(row) === share ? row : undefined
}

/**
 * すでにある置き場に、足りない列だけを足す（ADR-0020）。
 *
 * **`create table if not exists` は、表がある限り何もしない。** 列を 1 つ足したときに、新しく
 * 作った置き場では通り、動いている置き場では通らないという食い違いがここで生まれる。置き場は
 * 差し替えても消えないもの（ADR-0018）なので、**動いているほうに合わせる手立てが要る。**
 *
 * **足すだけで、落とさない。** 消す向きの手当ては、消してよいと決めたときに書く。
 */
function addMissingColumns(db: DatabaseSync): void {
  addMissingColumn(db, 'identities', 'name', 'text')
  // 前に席に着く時に選んだデッキ（ADR-0021、#194）。**選ぶ前の人には入っていない**——自分の
  // デッキを持つようになるより前からいる人も、初めて選ぶまでは空のままである。
  addMissingColumn(db, 'identities', 'last_deck', 'integer')
  // 前に CPU の席に選んだデッキ（ADR-0021、#195）。`last_deck` と同じく、選ぶ前の人には入っていない。
  addMissingColumn(db, 'identities', 'last_cpu_deck', 'integer')
  // 「決意」の使用を確認するか（ADR-0087）。既定の値を持たせるので、この列を知らない前の版が
  // `skip_animations` だけを書き込んでも失敗しない。
  addMissingColumn(db, 'screen_preferences', 'confirm_determination', 'integer not null default 0')
  // 部屋のルール（ADR-0021）。**ルールを持つ前の対戦は、構築戦を制限なしで打ったものである**
  // ——当時は形式という値が無く、禁止／制限リストはどこにも当てていなかった。
  addMissingColumn(db, 'duels', 'format', "text not null default '構築戦'")
  addMissingColumn(db, 'duels', 'restriction', 'text')
  // 共有ごとに、ログインしていない人にも渡せる URL の鍵を持たせる（ADR-0022、#197）。行番号
  // （`shares.id`）とは別の、言い当てられない値である。行番号は認証済みの接続でしか使わない
  // （取り消す・公開範囲を変える）ので連番のままでよいが、こちらは未ログインにも渡す URL に
  // 載るので、総当たりに耐えなければならない。
  addMissingColumn(db, 'shares', 'public_key', 'text')
  backfillSharePublicKeys(db)
  // 列を足した直後は同じ行に 2 度当てられない保証が無い（`addMissingColumn` は列を足すだけ）。
  // 一意にするのはここで確実に埋めた後——先に張ると、埋め終わるまでの間に重ねて書き込む余地が
  // 生まれる。
  db.exec('create unique index if not exists shares_by_public_key on shares (public_key)')
}

/** 推測できない値を作る（`sign-in.ts` の `newToken` と同じ作り方）。 */
function newSharePublicKey(): ShareKey {
  return randomBytes(32).toString('base64url')
}

/** `public_key` を持たない行（列を足した直後の既存の共有）に、1 行ずつ値を埋める。 */
function backfillSharePublicKeys(db: DatabaseSync): void {
  const rows = db.prepare('select id from shares where public_key is null').all()
  if (rows.length === 0) return

  const set = db.prepare('update shares set public_key = ? where id = ?')
  for (const row of rows) set.run(newSharePublicKey(), int(row as Row, 'id'))
}

function addMissingColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const columns = db.prepare(`pragma table_info(${table})`).all()
  if (columns.some((each) => text(each as Row, 'name') === column)) return

  db.exec(`alter table ${table} add column ${column} ${definition}`)
}

/**
 * 画面の好み（ADR-0083、ADR-0087）。ログインした人ごとに覚える。形式は通信のもの（`protocol.ts`）と
 * 同じで、置き場から取得する時は全部の項目を持つ。
 */
export type ScreenPreferences = Required<Extract<ToClient, { readonly kind: '画面の好み' }>['preferences']>

/** 保存する時は、切り替えた項目だけを渡す（ADR-0087）。渡さなかった項目は、そのまま残る。 */
export type ScreenPreferenceChanges = Extract<FromClient, { readonly kind: '画面の好みを保存する' }>['preferences']

export interface Store {
  /**
   * 書き足す。**渡された並びを 1 つのまとまりとして書く。**
   *
   * 途中で落ちて、1 手ぶんが半分だけ書かれた状態にしない。
   */
  write(records: readonly DuelRecord[]): void
  /**
   * まだ閉じていない対戦。立て直したときにここから戻す（ADR-0018）。
   *
   * 閉じた対戦は返らない。**記録としては残っているが、戻す先の部屋が無い**（ADR-0017）。
   *
   * JSON として読めない列がある対戦も、落とさずに `読めない` として返す（#342）。1 つの対戦の
   * ために、ほかの対戦まで戻せなくならないようにする。
   */
  openDuels(): readonly OpenDuel[]
  /**
   * その身元に紐づく識別子。**初めてなら作る**（ADR-0019）。
   *
   * 同じ `(発行元, sub)` からは何度呼んでも同じものが返る。ログインするたびに新しい人が
   * 増えないための約束であり、**席に戻れるかどうかがここに乗っている。**
   */
  identify(issuer: string, subject: string): ParticipantId
  /**
   * その人が付けた表示名。まだ決めていなければ `undefined`（ADR-0020）。
   *
   * **決まりを見るのはここではない**（`name.ts`）。置き場は、通ったものを預かって返すだけである。
   */
  nameOf(participant: ParticipantId): string | undefined
  /** 表示名を付ける。すでに付いていれば付け替える（ADR-0020）。 */
  rename(participant: ParticipantId, name: string): void
  /** セッションを開く。渡すのは合言葉ではなく、その要約（`sign-in.ts` の `digest`）。 */
  openSession(digest: string, participant: ParticipantId): void
  /**
   * その要約に紐づく人。無ければ `undefined`。
   *
   * `since` より前に開いたものは無かったことにする。**寿命を決めるのは呼ぶ側**（`sign-in.ts`）
   * で、ここは言われた線で切るだけである。Cookie の寿命はブラウザに預けたものなので、
   * 送られてきたものが古いかどうかは置き場の側でも見る。
   */
  sessionHolder(digest: string, since: number): ParticipantId | undefined
  /**
   * その人が持っているデッキ。作った順に並ぶ（ADR-0021）。
   *
   * **決まりを見るのはここではない**（`owned-deck.ts`）。置き場は、通ったものを預かって返すだけ
   * である。
   */
  decksOf(owner: ParticipantId): readonly OwnedDeck[]
  /**
   * デッキを残す。`deck` が `undefined` なら新しく作り、あればその人のものを上書きする。
   *
   * 残した識別子を返す。**上書きしようとしたデッキがその人のものでなければ `undefined`**——
   * 他人のデッキの識別子を送っても、書き換えられない。
   */
  saveDeck(owner: ParticipantId, deck: DeckId | undefined, draft: DeckDraft): DeckId | undefined
  /** その人のデッキを消す。**その人のものでなければ何もせず `false`。** */
  deleteDeck(owner: ParticipantId, deck: DeckId): boolean
  /**
   * その人が前に席に着く時に選んだデッキ（ADR-0021、#194）。まだ選んでいなければ `undefined`。
   *
   * **そのデッキがまだあるかは見ない。** 消えたものを指したままになりうるので、使う側が読む時に
   * 確かめる（`deck.ts` の `withOwnedDecks`）。消す時に覚えているほうも消しに行くと、デッキが
   * 置き場から消える道が増えるたびに消し漏れる。
   */
  lastChosenDeckOf(owner: ParticipantId): DeckId | undefined
  /**
   * 席に着く時に選んだデッキを覚える。**前に覚えたものは置き換わる。**
   *
   * **そのデッキがその人のものかは見ない。** 覚えるのは識別子だけで、読む時に持っているデッキと
   * 突き合わせる（`deck.ts` の `withOwnedDecks`）ので、他人のものが入っていても引けない。
   * **持ち主を確かめるのは呼ぶ側である**（`serve.ts`）——書くものと引けるものを別々に見る。
   */
  rememberChosenDeck(owner: ParticipantId, deck: DeckId): void
  /**
   * 前に CPU の席に選んだデッキ（ADR-0021、#195）。**`lastChosenDeckOf` とは別に覚える**——自分が
   * 座るデッキと CPU に持たせるデッキは違ってよい。まだ選んでいなければ `undefined`。
   * そのデッキがまだあるかは見ない（`lastChosenDeckOf` と同じ）。
   */
  lastChosenCpuDeckOf(owner: ParticipantId): DeckId | undefined
  /** CPU の席に選んだデッキを覚える。**前に覚えたものは置き換わる。** 持ち主を確かめるのは呼ぶ側。 */
  rememberChosenCpuDeck(owner: ParticipantId, deck: DeckId): void
  /**
   * レシピを見つけるか、無ければ作る（ADR-0022）。
   *
   * **同じ鍵なら、すでにあるものをそのまま使う。** 鍵は中身から決まる（`recipe.ts` の
   * `recipeKeyOf`）ので、渡された `cards` は初めて作る時にしか書き込まれない——2 度目以降は
   * 中身が変わらないことが前提であり、揃えたはずの並びが違っても黙って上書きしない。
   */
  ensureRecipe(key: RecipeKey, cards: readonly string[]): void
  /** そのレシピの中身。無ければ `undefined`。 */
  recipeCards(key: RecipeKey): readonly string[] | undefined
  /**
   * 共有を 1 つ残す（ADR-0022）。
   *
   * **同じレシピに対する、その人の生きている共有は 1 つまで。** すでにあれば名前・解説・公開の
   * 段階・確かめた形式とリストを書き換え、無ければ新しく行を作る。**取り消し済みの共有は数えない**
   * ——取り消したあとにもう一度共有すると、新しい行が 1 つできる。
   */
  addShare(
    recipe: RecipeKey,
    owner: ParticipantId,
    draft: {
      readonly name: string
      readonly description: string
      readonly format: string
      readonly restriction: string | undefined
      readonly visibility: ShareVisibility
    },
  ): ShareId
  /** 識別子から共有を引く。**持ち主を見ない**——他人の共有もコピーできる（ADR-0022）。無ければ `undefined`。 */
  shareById(share: ShareId): StoredShare | undefined
  /**
   * 公開の鍵から共有を引く（ADR-0022、#197）。`/share/<鍵>` の口が使う。
   *
   * 取り消されていれば `undefined`。知らない鍵の場合と同じ形で返す——見分けても、開けない
   * ことは変わらない。
   */
  shareByPublicKey(key: ShareKey): StoredShare | undefined
  /** その人の共有全部（ADR-0022）。**取り消したものも含む**——共有した順。 */
  sharesOf(owner: ParticipantId): readonly StoredShare[]
  /** そのレシピにぶら下がる、取り消されていない共有。共有した順。 */
  sharesOfRecipe(recipe: RecipeKey): readonly StoredShare[]
  /** 共有を取り消す。**その人のものでなければ何もせず `false`。** */
  revokeShare(owner: ParticipantId, share: ShareId): boolean
  /**
   * 共有の公開の段階を変える。**その人のものでなければ何もせず `false`。**
   *
   * **取り消し済みの共有にも当てない。** 取り消した共有は取り消されたまま残る決まり（ADR-0022）
   * なので、あとから公開の段階だけを動かせてはならない。
   */
  setShareVisibility(owner: ParticipantId, share: ShareId, visibility: ShareVisibility): boolean
  /**
   * 「一覧に載せる」共有が 1 つ以上あるレシピの要約（ADR-0022）。
   *
   * 出るのは一番新しい「一覧に載せる」共有の名前と解説である。**取り消された共有は数えない。**
   */
  publicRecipes(order: RecipeListOrder): readonly StoredRecipeSummary[]
  /** コピーされたことを記録する。 */
  recordCopy(recipe: RecipeKey): void
  /**
   * ログイン済みの人が繋いだことを 1 件残す（#350）。残すのは身元と時刻だけ。
   *
   * 書けなかったときに接続を止めるかは呼ぶ側が決める（`serve.ts`）。ここは投げるだけである。
   */
  recordConnection(participant: ParticipantId): void
  /** その人の画面の好み（ADR-0083）。まだ保存していない項目は、既定の値（演出を表示する、「決意」は聞かない）。 */
  screenPreferencesOf(participant: ParticipantId): ScreenPreferences
  /** 画面の好みのうち、渡した項目を保存する。渡さなかった項目は変更しない（ADR-0087）。 */
  saveScreenPreferences(participant: ParticipantId, changes: ScreenPreferenceChanges): void
  close(): void
}

export interface OpenStoreOptions {
  /**
   * 時刻の引き方。既定は `Date.now`。
   *
   * **テストで差し込むために開けてある。** `Date.now()` を直に呼ぶ実装のままだと、書き込みが
   * 続けて起きる自然な流れでは行番号の順と時刻の順が必ず一致し、「時刻で並んでいる」ことと
   * 「行番号で並んでいる」ことをテストで見分けられない。時計を差し込めば、わざとずらして確かめ
   * られる。
   */
  readonly now?: () => number
}

/** 置き場を開く。無ければ作る。`:memory:` を渡すと、閉じたときに消えるものになる。 */
export function openStore(path: string, options: OpenStoreOptions = {}): Store {
  const now = options.now ?? Date.now
  const db = new DatabaseSync(path)
  // 落ちたときに書き終えた分が残るようにする。読み書きが並ぶわけではない（部屋を持つのは
  // 1 つのプロセスだけ、ADR-0014）が、追記の形が素直になる。
  db.exec('pragma journal_mode = wal')
  db.exec('pragma foreign_keys = on')
  db.exec(SCHEMA)
  addMissingColumns(db)

  const insertDuel = db.prepare(
    `insert into duels (code, name, seed, first, second, cpu, decks, started_at, format, restriction)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const insertStep = db.prepare('insert into steps (duel, ordinal, action, answers) values (?, ?, ?, ?)')
  // 合言葉ではなく行番号で閉じる。作り直せずに開いたまま残した、同じ合言葉の古い行（`room.ts`
  // の `restore`）まで閉じないため（#308）。
  const closeDuel = db.prepare('update duels set closed_at = ? where id = ? and closed_at is null')
  const openRows = db.prepare('select * from duels where closed_at is null order by id')
  const stepRows = db.prepare('select action, answers from steps where duel = ? order by ordinal')
  const stepCount = db.prepare('select count(*) as n from steps where duel = ?')
  const insertIdentity = db.prepare('insert or ignore into identities (issuer, subject) values (?, ?)')
  const identityRow = db.prepare('select id from identities where issuer = ? and subject = ?')
  const nameRow = db.prepare('select name from identities where id = ?')
  const setName = db.prepare('update identities set name = ? where id = ?')
  const insertSession = db.prepare('insert or replace into sessions (digest, identity, opened_at) values (?, ?, ?)')
  const sessionRow = db.prepare('select identity from sessions where digest = ? and opened_at >= ?')
  const deckRows = db.prepare('select id, name, description, cards from decks where owner = ? order by id')
  const insertDeck = db.prepare(
    'insert into decks (owner, name, description, cards, updated_at) values (?, ?, ?, ?, ?)',
  )
  // **持ち主も条件に入れる。** 識別子だけで引くと、他人のデッキを書き換えられる。
  const updateDeck = db.prepare(
    'update decks set name = ?, description = ?, cards = ?, updated_at = ? where id = ? and owner = ?',
  )
  const removeDeck = db.prepare('delete from decks where id = ? and owner = ?')
  const lastDeckRow = db.prepare('select last_deck from identities where id = ?')
  const setLastDeck = db.prepare('update identities set last_deck = ? where id = ?')
  const lastCpuDeckRow = db.prepare('select last_cpu_deck from identities where id = ?')
  const setLastCpuDeck = db.prepare('update identities set last_cpu_deck = ? where id = ?')

  // レシピと共有（ADR-0022）。`insert or ignore` は、鍵が同じレシピをもう一度作ろうとした時に
  // 何もしないためのもの——**鍵は中身から決まる**ので、同じ鍵なら中身も同じである。
  const insertRecipe = db.prepare('insert or ignore into recipes (key, cards) values (?, ?)')
  const recipeRow = db.prepare('select cards from recipes where key = ?')
  const insertShare = db.prepare(
    `insert into shares (recipe, owner, name, description, format, restriction, visibility, shared_at, public_key)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const shareRow = db.prepare('select * from shares where id = ?')
  // 取り消されていないことも条件に入れる。取り消された共有の URL は、公開の鍵からは何も
  // 返らない決まり（ADR-0022、#197）——持ち主に見せる `shareById` とはここで分かれる。
  const shareByPublicKeyRow = db.prepare('select * from shares where public_key = ? and revoked_at is null')
  const sharesByOwner = db.prepare('select * from shares where owner = ? order by id')
  const openSharesByRecipe = db.prepare('select * from shares where recipe = ? and revoked_at is null order by id')
  // **持ち主も条件に入れる。** 識別子だけで引くと、他人の共有を取り消せてしまう。
  const revoke = db.prepare('update shares set revoked_at = ? where id = ? and owner = ? and revoked_at is null')
  // **取り消し済みの共有には当てない。** `revoke` と同じ条件を持たせないと、取り消した共有の
  // 公開の段階だけがあとから変えられてしまう——取り消した共有は取り消されたまま残る決まり
  // （ADR-0022）に反する。
  const setVisibility = db.prepare(
    'update shares set visibility = ? where id = ? and owner = ? and revoked_at is null',
  )
  // 同じレシピに対する、その人のいま生きている共有（ADR-0022）。**もう一度共有すると、新しい
  // 行にはならず、この行が書き換わる。** 取り消し済みの行は対象にしない——取り消したあとの
  // 共有し直しは、新しい行として増える（既存の仕様のまま）。
  const liveShareByOwner = db.prepare(
    'select id from shares where recipe = ? and owner = ? and revoked_at is null',
  )
  const updateShare = db.prepare(
    `update shares set name = ?, description = ?, format = ?, restriction = ?, visibility = ?, shared_at = ?
     where id = ?`,
  )
  // 「一覧に載せる」で、取り消されていない共有だけを、レシピごとに集めるための元データ。集計は
  // JS 側で行う（`publicRecipes`）——SQLite の窓関数に頼らず、既存の `restore` などと同じ
  // 「単純な select のあとで畳む」やり方に揃える。
  // **`id desc` を添える。** 同じミリ秒に 2 つ共有されると `shared_at` が並び、どちらが先に
  // 積まれた行かが順序を決めてしまう。行番号は必ず後から増えるので、これで確実に新しい順になる。
  const publicShareRows = db.prepare(
    `select * from shares where visibility = '一覧に載せる' and revoked_at is null order by recipe, shared_at desc, id desc`,
  )
  const copyCount = db.prepare('select count(*) as n from recipe_copies where recipe = ?')
  const insertCopy = db.prepare('insert into recipe_copies (recipe, copied_at) values (?, ?)')
  const insertConnection = db.prepare('insert into connections (identity, connected_at) values (?, ?)')
  const preferencesRow = db.prepare('select skip_animations, confirm_determination from screen_preferences where identity = ?')
  // 項目ごとに別の文にする。届かなかった項目を、前の値のまま残すためである（ADR-0087）。
  // `skip_animations` には既定の値が無いので、行を作成する時は 0（演出を表示する）を入れる。
  const saveSkipAnimations = db.prepare(
    `insert into screen_preferences (identity, skip_animations) values (?, ?)
     on conflict (identity) do update set skip_animations = excluded.skip_animations`,
  )
  const saveConfirmDetermination = db.prepare(
    `insert into screen_preferences (identity, skip_animations, confirm_determination) values (?, 0, ?)
     on conflict (identity) do update set confirm_determination = excluded.confirm_determination`,
  )

  /**
   * いま開いている対戦の、合言葉から行番号への引き当て。
   *
   * 手を書き足すたびに引き直すと、閉じた同じ合言葉の行まで見えてしまう。**開いている 1 つに
   * 決まるのはここだけである。**
   */
  const openIds = new Map<RoomCode, number>()
  /** その対戦にいくつ手が書かれているか。並び順の番号に使う。 */
  const written = new Map<RoomCode, number>()

  for (const row of openRows.all()) {
    openIds.set(text(row, 'code'), int(row, 'id'))
    written.set(text(row, 'code'), int(stepCount.get(int(row, 'id')) ?? {}, 'n'))
  }

  function writeOne(record: DuelRecord): void {
    switch (record.kind) {
      case '始まった': {
        const result = insertDuel.run(
          record.code,
          record.name,
          record.seed,
          record.seats.先攻,
          record.seats.後攻,
          record.cpu ?? null,
          JSON.stringify(record.decks),
          now(),
          record.rules.format,
          record.rules.restriction ?? null,
        )
        openIds.set(record.code, Number(result.lastInsertRowid))
        written.set(record.code, 0)
        return
      }
      case '打たれた': {
        const duel = openIds.get(record.code)
        // 始まりを書いていない対戦の手は捨てる。手元で置き場を後から足した場合に起こりうる。
        // **書けないことでサーバを止めない**——記録が欠けるより、打てなくなるほうが重い。
        if (duel === undefined) return

        const ordinal = written.get(record.code) ?? 0
        insertStep.run(duel, ordinal, JSON.stringify(record.action), JSON.stringify(record.answers))
        written.set(record.code, ordinal + 1)
        return
      }
      case '閉じた': {
        const duel = openIds.get(record.code)
        if (duel !== undefined) closeDuel.run(now(), duel)
        openIds.delete(record.code)
        written.delete(record.code)
        return
      }
    }
  }

  /** 読み出した 1 行を `StoredShare` にする（ADR-0022）。 */
  function shareOf(row: Row): StoredShare {
    return {
      id: String(int(row, 'id')),
      key: text(row, 'public_key'),
      recipe: text(row, 'recipe'),
      owner: seatedAs(int(row, 'owner')),
      name: text(row, 'name'),
      description: text(row, 'description'),
      visibility: text(row, 'visibility') as ShareVisibility,
      sharedAt: int(row, 'shared_at'),
      revoked: maybeInt(row, 'revoked_at') !== undefined,
      format: text(row, 'format'),
      restriction: maybeText(row, 'restriction'),
    }
  }

  /**
   * 開いている対戦の 1 行を `OpenDuel` にする（ADR-0018）。
   *
   * JSON の列が読めなければ、合言葉と読めなかった列だけを返す（#342）。ここで落とすと、
   * 1 つの対戦のために立ち上がれなくなる。
   *
   * JSON として読めた値の形（配列か、`kind` を持つか）までは確かめない。違う形の多くは打ち直しで
   * 例外になって飛ばされる（`restore`）。黙って通る形も残るが、そういう行ができるのは置き場を
   * 手で直した時か、記録の形を変えた時だけである（#342）。
   */
  function openDuelOf(row: Row): OpenDuel {
    const code = text(row, 'code')
    try {
      return {
        kind: '読めた',
        code,
        name: text(row, 'name'),
        seed: int(row, 'seed'),
        seats: { 先攻: text(row, 'first'), 後攻: text(row, 'second') },
        cpu: maybeText(row, 'cpu'),
        decks: json(row, 'decks') as StoredDuel['decks'],
        rules: {
          format: text(row, 'format') as StoredDuel['rules']['format'],
          restriction: maybeText(row, 'restriction'),
        },
        steps: stepRows.all(int(row, 'id')).map((step, index) => ({
          action: json(step, 'action', `action（${index + 1} 手目）`) as StoredDuel['steps'][number]['action'],
          answers: json(step, 'answers', `answers（${index + 1} 手目）`) as StoredDuel['steps'][number]['answers'],
        })),
      }
    } catch (thrown) {
      if (thrown instanceof UnreadableColumn) return { kind: '読めない', code, reason: thrown.message }
      throw thrown
    }
  }

  /**
   * 「一覧に載せる」共有を、レシピごとに畳んで要約にし、指定した並びで返す（ADR-0022）。
   *
   * **一番新しいものの名前と解説を使う。** `publicShareRows` はレシピごとに新しい順で並んでいる
   * ので、初めて出てきた行がそのレシピの一番新しい共有である——「身内に渡すつもりのものが
   * 新着に流れる」ことを防ぐ設定（ADR-0022）なので、ここで畳む元も「一覧に載せる」共有だけに
   * 絞ってある（取り消された共有と同じく `publicShareRows` に含まれない）。
   */
  function publicRecipesOf(order: RecipeListOrder): readonly StoredRecipeSummary[] {
    const newest = new Map<RecipeKey, StoredShare>()
    for (const row of publicShareRows.all()) {
      const share = shareOf(row as Row)
      if (!newest.has(share.recipe)) newest.set(share.recipe, share)
    }

    const withCopies = [...newest.values()].map((share) => ({
      share,
      copies: int((copyCount.get(share.recipe) ?? {}) as Row, 'n'),
    }))
    // **時刻が並んだら、行番号の新しいほうを勝たせる。** 同じミリ秒に 2 つ共有されることがあり
    // うる（テストでも起こる）ので、`shared_at` だけでは決まらない場合がある。
    withCopies.sort(
      (left, right) =>
        (order === 'コピー数' ? right.copies - left.copies : 0) ||
        right.share.sharedAt - left.share.sharedAt ||
        Number(right.share.id) - Number(left.share.id),
    )

    return withCopies.map(({ share, copies }) => ({
      key: share.recipe,
      name: share.name,
      description: share.description,
      copies,
    }))
  }

  return {
    write: (records) => {
      if (records.length === 0) return

      db.exec('begin')
      try {
        for (const record of records) writeOne(record)
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
    },
    openDuels: () => openRows.all().map(openDuelOf),
    identify: (issuer, subject) => {
      // 入れてから引く。**入っていれば入れないので**、初めてでも 2 度目でも同じ行に行き着く。
      insertIdentity.run(issuer, subject)
      const row = identityRow.get(issuer, subject)
      if (row === undefined) throw new Error(`身元を作れませんでした: ${issuer}`)

      return seatedAs(int(row, 'id'))
    },
    nameOf: (participant) => {
      const row = nameRow.get(identityOf(participant))
      return row === undefined ? undefined : maybeText(row, 'name')
    },
    rename: (participant, name) => {
      setName.run(name, identityOf(participant))
    },
    openSession: (digest, participant) => {
      insertSession.run(digest, identityOf(participant), now())
    },
    sessionHolder: (digest, since) => {
      const row = sessionRow.get(digest, since)
      return row === undefined ? undefined : seatedAs(int(row, 'identity'))
    },
    decksOf: (owner) =>
      deckRows.all(identityOf(owner)).map((row) => ({
        id: String(int(row, 'id')),
        name: text(row, 'name'),
        description: text(row, 'description'),
        cards: JSON.parse(text(row, 'cards')) as readonly string[],
      })),
    saveDeck: (owner, deck, draft) => {
      const cards = JSON.stringify(draft.cards)
      if (deck === undefined) {
        const result = insertDeck.run(identityOf(owner), draft.name, draft.description, cards, now())
        return String(result.lastInsertRowid)
      }

      const row = deckRowOf(deck)
      if (row === undefined) return undefined

      const result = updateDeck.run(draft.name, draft.description, cards, now(), row, identityOf(owner))
      return Number(result.changes) === 0 ? undefined : deck
    },
    deleteDeck: (owner, deck) => {
      const row = deckRowOf(deck)
      if (row === undefined) return false

      return Number(removeDeck.run(row, identityOf(owner)).changes) > 0
    },
    lastChosenDeckOf: (owner) => {
      const row = lastDeckRow.get(identityOf(owner))
      if (row === undefined) return undefined

      const deck = maybeInt(row, 'last_deck')
      return deck === undefined ? undefined : String(deck)
    },
    rememberChosenDeck: (owner, deck) => {
      const row = deckRowOf(deck)
      // 読めない形の識別子は、指せるデッキが無いのと同じである（`deckRowOf`）。覚えずに捨てる。
      if (row === undefined) return

      setLastDeck.run(row, identityOf(owner))
    },
    lastChosenCpuDeckOf: (owner) => {
      const row = lastCpuDeckRow.get(identityOf(owner))
      if (row === undefined) return undefined

      const deck = maybeInt(row, 'last_cpu_deck')
      return deck === undefined ? undefined : String(deck)
    },
    rememberChosenCpuDeck: (owner, deck) => {
      const row = deckRowOf(deck)
      if (row === undefined) return

      setLastCpuDeck.run(row, identityOf(owner))
    },
    ensureRecipe: (key, cards) => {
      insertRecipe.run(key, JSON.stringify(cards))
    },
    recipeCards: (key) => {
      const row = recipeRow.get(key)
      return row === undefined ? undefined : (JSON.parse(text(row, 'cards')) as readonly string[])
    },
    addShare: (recipe, owner, draft) => {
      // **同じレシピに対する、その人の生きている共有は 1 つまで。** すでにあれば書き換え、
      // 無ければ新しく作る。取り消し済みの行は対象にしない——取り消したあとの共有し直しは、
      // 新しい行として増える（既存の仕様のまま）。
      const existing = liveShareByOwner.get(recipe, identityOf(owner))
      if (existing !== undefined) {
        const row = int(existing as Row, 'id')
        updateShare.run(draft.name, draft.description, draft.format, draft.restriction ?? null, draft.visibility, now(), row)
        return String(row)
      }

      const result = insertShare.run(
        recipe,
        identityOf(owner),
        draft.name,
        draft.description,
        draft.format,
        draft.restriction ?? null,
        draft.visibility,
        now(),
        newSharePublicKey(),
      )
      return String(result.lastInsertRowid)
    },
    shareById: (share) => {
      const row = shareRowOf(share)
      if (row === undefined) return undefined

      const found = shareRow.get(row)
      return found === undefined ? undefined : shareOf(found as Row)
    },
    shareByPublicKey: (key) => {
      const found = shareByPublicKeyRow.get(key)
      return found === undefined ? undefined : shareOf(found as Row)
    },
    sharesOf: (owner) => sharesByOwner.all(identityOf(owner)).map((row) => shareOf(row as Row)),
    sharesOfRecipe: (recipe) => openSharesByRecipe.all(recipe).map((row) => shareOf(row as Row)),
    revokeShare: (owner, share) => {
      const row = shareRowOf(share)
      if (row === undefined) return false

      return Number(revoke.run(now(), row, identityOf(owner)).changes) > 0
    },
    setShareVisibility: (owner, share, visibility) => {
      const row = shareRowOf(share)
      if (row === undefined) return false

      return Number(setVisibility.run(visibility, row, identityOf(owner)).changes) > 0
    },
    publicRecipes: (order) => publicRecipesOf(order),
    recordCopy: (recipe) => {
      insertCopy.run(recipe, now())
    },
    recordConnection: (participant) => {
      insertConnection.run(identityOf(participant), now())
    },
    screenPreferencesOf: (participant) => {
      const row = preferencesRow.get(identityOf(participant))
      return {
        skipAnimations: row !== undefined && int(row, 'skip_animations') !== 0,
        confirmDetermination: row !== undefined && int(row, 'confirm_determination') !== 0,
      }
    },
    saveScreenPreferences: (participant, changes) => {
      const identity = identityOf(participant)
      if (changes.skipAnimations !== undefined) saveSkipAnimations.run(identity, changes.skipAnimations ? 1 : 0)
      if (changes.confirmDetermination !== undefined) saveConfirmDetermination.run(identity, changes.confirmDetermination ? 1 : 0)
    },
    close: () => {
      db.close()
    },
  }
}
