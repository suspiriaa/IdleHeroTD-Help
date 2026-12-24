// A small arithmetic evaluator for the formula strings of the model tables (skill-timing.json
// uptime.forms, skill-power.json symbols.W): numbers, named values, + − × ÷ and parentheses. It keeps
// the formulas in the tables instead of copying them into code.

type Token = { kind: 'number'; value: number } | { kind: 'name'; value: string } | { kind: 'op'; value: string }

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/()]))/y

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.trimEnd().length) {
    const at = TOKEN.lastIndex
    const match = TOKEN.exec(text)
    if (!match) throw new SyntaxError(`formula "${text}": unexpected text at ${at}`)
    if (match[1] !== undefined) tokens.push({ kind: 'number', value: Number(match[1]) })
    else if (match[2] !== undefined) tokens.push({ kind: 'name', value: match[2] })
    else tokens.push({ kind: 'op', value: match[3] })
  }
  return tokens
}

const tokenMemo = new Map<string, Token[]>()

function tokensOf(text: string): Token[] {
  let tokens = tokenMemo.get(text)
  if (!tokens) {
    tokens = tokenize(text)
    tokenMemo.set(text, tokens)
  }
  return tokens
}

/** Evaluates a table formula with the given named values; throws for an unknown name or bad syntax. */
export function evaluateFormula(text: string, values: Readonly<Record<string, number>>): number {
  const tokens = tokensOf(text)
  let at = 0
  const peek = (): Token | undefined => tokens[at]
  const isOp = (value: string): boolean => peek()?.kind === 'op' && peek()?.value === value

  function primary(): number {
    const token = tokens[at++]
    if (!token) throw new SyntaxError(`formula "${text}": unexpected end`)
    if (token.kind === 'number') return token.value
    if (token.kind === 'name') {
      if (!Object.hasOwn(values, token.value)) throw new Error(`formula "${text}": no value for ${token.value}`)
      return values[token.value]
    }
    if (token.value === '-') return -primary()
    if (token.value !== '(') throw new SyntaxError(`formula "${text}": unexpected ${token.value}`)
    const inner = sum()
    if (!isOp(')')) throw new SyntaxError(`formula "${text}": missing )`)
    at += 1
    return inner
  }

  function product(): number {
    let value = primary()
    while (isOp('*') || isOp('/')) {
      const op = tokens[at++].value
      const right = primary()
      value = op === '*' ? value * right : value / right
    }
    return value
  }

  function sum(): number {
    let value = product()
    while (isOp('+') || isOp('-')) {
      const op = tokens[at++].value
      const right = product()
      value = op === '+' ? value + right : value - right
    }
    return value
  }

  const result = sum()
  if (at !== tokens.length) throw new SyntaxError(`formula "${text}": unexpected text after the end`)
  return result
}
