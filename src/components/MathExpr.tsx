import React from 'react';

interface MathExprProps {
  expr: string;
  className?: string;
  inline?: boolean;
}

type Token =
  | { type: 'text'; value: string }
  | { type: 'frac'; num: string; den: string }
  | { type: 'sup'; base: string; exp: string }
  | { type: 'sub'; base: string; sub: string };

function readBraced(str: string, start: number): { content: string; end: number } {
  if (str[start] !== '{') {
    return { content: str[start] ?? '', end: start + 1 };
  }
  let depth = 0;
  let i = start;
  while (i < str.length) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) {
        return { content: str.slice(start + 1, i), end: i + 1 };
      }
    }
    i++;
  }
  return { content: str.slice(start + 1), end: str.length };
}

function tokenizeMath(input: string): Token[] {
  const normalized = input
    .replace(/<=/g, ' ≤ ')
    .replace(/>=/g, ' ≥ ')
    .replace(/!=/g, ' ≠ ')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\implies/g, ' → ')
    .replace(/\\rightarrow|\\to/g, ' → ')
    .replace(/\\pm/g, '±')
    .replace(/\\circ/g, '°')
    .replace(/\\left\(/g, '(')
    .replace(/\\right\)/g, ')')
    .replace(/\\left\[/g, '[')
    .replace(/\\right\]/g, ']')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\{,\}/g, ',')
    .replace(/\\%/g, '%')
    .replace(/\\cdot/g, ' · ')
    .replace(/\\times/g, ' × ');

  const tokens: Token[] = [];
  let i = 0;
  let buffer = '';

  const flushBuffer = () => {
    if (buffer) {
      tokens.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < normalized.length) {
    if (normalized.startsWith('\\frac', i)) {
      flushBuffer();
      const numPart = readBraced(normalized, i + 5);
      const denPart = readBraced(normalized, numPart.end);
      tokens.push({ type: 'frac', num: numPart.content, den: denPart.content });
      i = denPart.end;
      continue;
    }

    if (normalized[i] === '^') {
      const expPart = readBraced(normalized, i + 1);
      // Extract the immediately preceding base character/group if present in buffer
      let base = '';
      if (buffer.length > 0) {
        if (buffer.endsWith(')')) {
          base = '';
        } else {
          const match = buffer.match(/([a-zA-Z0-9]+)$/);
          if (match) {
            base = match[1];
            buffer = buffer.slice(0, buffer.length - base.length);
          }
        }
      }
      flushBuffer();
      tokens.push({ type: 'sup', base, exp: expPart.content });
      i = expPart.end;
      continue;
    }

    if (normalized[i] === '_') {
      const subPart = readBraced(normalized, i + 1);
      flushBuffer();
      tokens.push({ type: 'sub', base: '', sub: subPart.content });
      i = subPart.end;
      continue;
    }

    buffer += normalized[i];
    i++;
  }
  flushBuffer();
  return tokens;
}

function formatTextSegment(text: string): React.ReactNode[] {
  // Style single math variables (a, b, c, d, f, g, h, m, n, p, r, t, w, x, y, D, Q, H, P) nicely
  const parts = text.split(/(\b[a-zA-Z]\b(?=\s*(?:\(|=|<|>|≤|≥|≠|\+|-|\)|,|·|×|$))|[0-9]+(?:\.[0-9]+)?)/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^[a-zA-Z]$/.test(part)) {
      return (
        <span key={idx} className="italic font-serif font-medium px-[0.5px]">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MathExpr: React.FC<MathExprProps> = ({ expr, className = '', inline = true }) => {
  const tokens = tokenizeMath(expr);

  const Wrapper = inline ? 'span' : 'div';

  return (
    <Wrapper
      className={`${inline ? 'inline' : 'block'} max-w-full break-words leading-relaxed ${className}`}
      style={{ fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}
    >
      {tokens.map((tok, idx) => {
        if (tok.type === 'text') {
          return (
            <span key={idx} className="whitespace-normal break-words">
              {formatTextSegment(tok.value)}
            </span>
          );
        }
        if (tok.type === 'frac') {
          return (
            <span
              key={idx}
              className="inline-flex flex-col items-center justify-center align-middle mx-1 my-0.5 text-[0.92em] leading-none whitespace-nowrap"
              aria-label={`${tok.num} over ${tok.den}`}
            >
              <span className="px-1.5 pb-0.5 border-b-[1.5px] border-current text-center min-w-[1.25em]">
                <MathExpr expr={tok.num} />
              </span>
              <span className="px-1.5 pt-0.5 text-center min-w-[1.25em]">
                <MathExpr expr={tok.den} />
              </span>
            </span>
          );
        }
        if (tok.type === 'sup') {
          return (
            <span key={idx} className="inline whitespace-nowrap">
              {tok.base && (
                <span className={/^[a-zA-Z]$/.test(tok.base) ? 'italic font-serif font-medium' : ''}>
                  {tok.base}
                </span>
              )}
              <sup className="text-[0.72em] leading-none -top-[0.42em] relative font-semibold ml-[0.5px]">
                <MathExpr expr={tok.exp} />
              </sup>
            </span>
          );
        }
        return (
          <span key={idx} className="inline whitespace-nowrap">
            {tok.base}
            <sub className="text-[0.72em] leading-none -bottom-[0.2em] relative font-semibold ml-[0.5px]">
              <MathExpr expr={tok.sub} />
            </sub>
          </span>
        );
      })}
    </Wrapper>
  );
};

/**
 * Renders prose that may contain inline $...$ math segments cleanly with vertical fractions and exponents.
 */
export const RichMathText: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
  const segments = text.split(/(\$[^$]+\$)/g);
  return (
    <span className={`inline leading-relaxed ${className}`}>
      {segments.map((seg, i) => {
        if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
          return <MathExpr key={i} expr={seg.slice(1, -1)} className="font-semibold text-white mx-0.5" />;
        }
        return <React.Fragment key={i}>{seg}</React.Fragment>;
      })}
    </span>
  );
};
