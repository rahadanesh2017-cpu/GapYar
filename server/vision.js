export function imageMimeFromName(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return 'image/png';
}

export function toDataUrl(buffer, mime) {
  return `data:${mime};base64,${Buffer.from(buffer).toString('base64')}`;
}

export function openAiImagePart(dataUrl) {
  return { type: 'image_url', image_url: { url: dataUrl } };
}

export function anthropicImagePart(buffer, mime) {
  return {
    type: 'image',
    source: { type: 'base64', media_type: mime, data: Buffer.from(buffer).toString('base64') },
  };
}

// Normalize our stored/openai-style message content into Anthropic content blocks.
export function toAnthropicContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out = [];
  for (const part of content) {
    if (!part) continue;
    if (part.type === 'text' && typeof part.text === 'string') {
      out.push({ type: 'text', text: part.text });
    } else if (part.type === 'image_url' && part.image_url?.url) {
      const url = String(part.image_url.url);
      const m = /^data:([^;]+);base64,(.+)$/.exec(url);
      if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      // raw/base64 without data: prefix is ambiguous; skip rather than send broken payload
    }
  }
  return out.length ? out : '';
}
