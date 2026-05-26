import express from 'express'
import cors from 'cors'
import { translateText } from './translateService.js'

const app = express()
const PORT = process.env.PORT || 3001

app.use(cors())
app.use(express.json())

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.get('/api/hello', (_req, res) => {
  res.json({
    message: 'Xin chào từ Node.js + Express!',
    stack: ['Node.js', 'Express', 'React', 'Vite'],
  })
})

app.post('/api/translate', async (req, res) => {
  const { text, target = 'vi', source = 'auto' } = req.body

  if (!text?.trim()) {
    return res.status(400).json({
      error: 'Thiếu nội dung cần dịch',
    })
  }

  try {
    const result = await translateText(text, target, source)

    res.json({
      translated: result.text,
      detectedLanguage: result.detectedLanguage,
      provider: result.provider,
    })
  } catch (err) {
    console.error('Translate error:', err.message)

    res.status(500).json({
      error: err.message || 'Dịch thất bại. Thử lại sau.',
    })
  }
})

app.listen(PORT, () => {
  console.log(`API server: http://localhost:${PORT}`)
})
