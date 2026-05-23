const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
const PORT = process.env.PORT || 3000;

['./uploads', './data', './public'].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

const storage = multer.diskStorage({
  destination: './uploads/',
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });

const LOOKS_FILE = './data/looks.json';
const getLooks = () => {
  try { return JSON.parse(fs.readFileSync(LOOKS_FILE, 'utf8')); }
  catch { return []; }
};
const saveLooks = looks => fs.writeFileSync(LOOKS_FILE, JSON.stringify(looks, null, 2));

app.use(express.json({ limit: '60mb' }));
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

app.get('/api/looks', (req, res) => res.json(getLooks()));

app.post('/api/upload', upload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
  const looks = getLooks();
  const look = {
    id: Date.now().toString(),
    filename: req.file.filename,
    url: `/uploads/${req.file.filename}`,
    title: req.body.title || 'Мой лук',
    date: new Date().toISOString(),
    tags: req.body.tags ? req.body.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
    notes: req.body.notes || '',
    analysis: null
  };
  looks.unshift(look);
  saveLooks(looks);
  res.json(look);
});

app.delete('/api/looks/:id', (req, res) => {
  let looks = getLooks();
  const look = looks.find(l => l.id === req.params.id);
  if (look) {
    fs.unlink(`./uploads/${look.filename}`, () => {});
    looks = looks.filter(l => l.id !== req.params.id);
    saveLooks(looks);
  }
  res.json({ ok: true });
});

app.patch('/api/looks/:id', (req, res) => {
  const looks = getLooks();
  const idx = looks.findIndex(l => l.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  looks[idx] = { ...looks[idx], ...req.body };
  saveLooks(looks);
  res.json(looks[idx]);
});

const PROMPT = `Ты — опытный профессиональный стилист. Анализируй образ девушки с цветотипом "Тёмная Осень": тёмно-каштановые волосы, тёплые карие глаза, оливковая кожа с золотистым подтоном.

Ответь СТРОГО в формате JSON (только JSON, без markdown, без пояснений снаружи):

{
  "colors": { "score": <1-10>, "comment": "<2-3 предложения о цветовой гармонии и соответствии цветотипу>" },
  "silhouette": { "score": <1-10>, "comment": "<2-3 предложения о силуэте, пропорциях, фасонах>" },
  "style": { "score": <1-10>, "comment": "<2-3 предложения о стилевой целостности образа>" },
  "overall": <1-10>,
  "pros": ["<плюс 1>", "<плюс 2>", "<плюс 3>"],
  "tips": ["<конкретный совет 1>", "<конкретный совет 2>"],
  "summary": "<одно вдохновляющее предложение об образе>"
}`;

app.post('/api/analyze', async (req, res) => {
  const { imageBase64, mediaType, apiKey, lookId } = req.body;
  if (!apiKey) return res.status(400).json({ error: 'API ключ не указан. Добавь его в настройках ⚙' });
  if (!imageBase64) return res.status(400).json({ error: 'Изображение не получено' });

  try {
    const client = new Anthropic({ apiKey });
    const msg = await client.messages.create({
      model: 'claude-opus-4-7',
      max_tokens: 1200,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType || 'image/jpeg', data: imageBase64 } },
          { type: 'text', text: PROMPT }
        ]
      }]
    });

    let analysis;
    const raw = msg.content[0].text;
    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      analysis = JSON.parse(jsonMatch ? jsonMatch[0] : raw);
    } catch {
      analysis = { error: 'Не удалось разобрать ответ', raw };
    }

    if (lookId) {
      const looks = getLooks();
      const idx = looks.findIndex(l => l.id === lookId);
      if (idx !== -1) { looks[idx].analysis = analysis; saveLooks(looks); }
    }

    res.json({ analysis });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Ошибка API' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ✨ Сайт Полины запущен на порту ${PORT}\n`);
});
