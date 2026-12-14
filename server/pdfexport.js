import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pdfMake from 'pdfmake';
import { APP_ROOT } from './paths.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(HERE, 'node_modules', 'vazirmatn', 'fonts', 'ttf');

let fontsConfigured = false;
function ensureFonts() {
  if (fontsConfigured) return;
  pdfMake.fonts = {
    Vazirmatn: {
      normal: path.join(FONT_DIR, 'Vazirmatn-Regular.ttf'),
      bold: path.join(FONT_DIR, 'Vazirmatn-Bold.ttf'),
      italics: path.join(FONT_DIR, 'Vazirmatn-Regular.ttf'),
      bolditalics: path.join(FONT_DIR, 'Vazirmatn-Bold.ttf'),
    },
  };
  pdfMake.setLocalAccessPolicy(() => true);
  fontsConfigured = true;
}

function stripMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/g, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .trim();
}

export async function conversationToPdf(title, messages) {
  ensureFonts();
  const content = [];
  content.push({ text: title || 'گفتگو', style: 'title' });

  for (const m of messages) {
    if (!m.content) continue;
    const isUser = m.role === 'user';
    content.push({
      columns: [
        { width: 70, text: isUser ? 'کاربر' : 'دستیار', style: isUser ? 'userLabel' : 'assistantLabel' },
        { width: '*', text: stripMarkdown(m.content), style: 'body' },
      ],
      margin: [0, 6, 0, 6],
    });
  }

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 40],
    defaultStyle: { font: 'Vazirmatn', fontSize: 10, direction: 'rtl', lineHeight: 1.6 },
    styles: {
      title: { fontSize: 16, bold: true, margin: [0, 0, 0, 16], color: '#4f6ef7' },
      userLabel: { fontSize: 10, bold: true, color: '#333' },
      assistantLabel: { fontSize: 10, bold: true, color: '#4f6ef7' },
      body: { fontSize: 10 },
    },
    content,
  };

  const doc = pdfMake.createPdf(docDefinition);
  return await doc.getBuffer();
}
