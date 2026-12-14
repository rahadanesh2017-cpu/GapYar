// Pure helpers for the prompt-based tool protocol (no imports, unit-testable).

export const TOOL_OPEN = '<tool_call>';
export const TOOL_CLOSE = '</tool_call>';

function longestPrefixSuffix(text, marker) {
  const max = Math.min(text.length, marker.length - 1);
  for (let n = max; n > 0; n--) {
    if (marker.startsWith(text.slice(text.length - n))) return n;
  }
  return 0;
}

export class ToolCallFilter {
  constructor(onText) {
    this.onText = onText;
    this.buf = '';
    this.full = '';
    this.inTool = false;
    this.calls = [];
  }

  push(chunk) {
    if (!chunk) return;
    this.full += chunk;
    this.buf += chunk;
    let out = '';
    for (;;) {
      if (!this.inTool) {
        const i = this.buf.indexOf(TOOL_OPEN);
        if (i >= 0) {
          out += this.buf.slice(0, i);
          this.buf = this.buf.slice(i + TOOL_OPEN.length);
          this.inTool = true;
          continue;
        }
        const keep = longestPrefixSuffix(this.buf, TOOL_OPEN);
        out += this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        break;
      }
      const j = this.buf.indexOf(TOOL_CLOSE);
      if (j >= 0) {
        this.calls.push(this.buf.slice(0, j));
        this.buf = this.buf.slice(j + TOOL_CLOSE.length);
        this.inTool = false;
        continue;
      }
      break;
    }
    if (out) this.onText(out);
  }

  flush() {
    if (this.inTool) {
      this.calls.push(this.buf);
      this.buf = '';
      return;
    }
    if (this.buf) {
      this.onText(this.buf);
      this.buf = '';
    }
  }
}

export function parseToolCall(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const name = String(obj.name || obj.tool || '').trim();
  if (!name) return null;
  let args = obj.arguments ?? obj.args ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  if (!args || typeof args !== 'object') args = {};
  return { name, arguments: args };
}

export function safeCalc(expression) {
  const src = String(expression || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[×✕]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/\^/g, '**')
    .replace(/٪/g, '%')
    .replace(/\s+/g, '');
  if (!src) throw new Error('empty expression');
  if (!/^[0-9+\-*/%().]+$/.test(src.replace(/\*\*/g, ''))) {
    throw new Error('invalid characters in expression');
  }
  if (src.length > 200) throw new Error('expression too long');
  const value = Function('"use strict";return (' + src + ')')();
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('invalid result');
  return value;
}
