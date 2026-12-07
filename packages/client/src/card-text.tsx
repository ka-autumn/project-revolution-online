/** 能力テキストの行。1 行につき段落を 1 つ描き、行頭に●を付ける。空白だけの行には付けない。 */
export function CardTextParagraphs({ lines, className = '' }: { readonly lines: readonly string[]; readonly className?: string }) {
  return (
    <>
      {lines.map((line) => (
        <p class={className}>
          {line.trim() !== '' && (
            <>
              {/* 記号を本文に混ぜると読み上げられるので、表示だけの要素に分ける。 */}
              <span aria-hidden="true">●</span>
              {line}
            </>
          )}
        </p>
      ))}
    </>
  )
}
