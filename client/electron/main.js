import { app, BrowserWindow, ipcMain, desktopCapturer, screen } from 'electron'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

let mainWindow = null
let overlayWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 750,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.loadURL('http://localhost:5173')
}

async function captureRegion(bounds) {
  const display = screen.getPrimaryDisplay()
  const scaleFactor = display.scaleFactor
  const logicalW = display.bounds.width
  const logicalH = display.bounds.height

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(logicalW * scaleFactor),
      height: Math.round(logicalH * scaleFactor),
    },
  })

  const source = sources.find((s) => s.id.startsWith('screen')) ?? sources[0]
  if (!source) throw new Error('Không tìm thấy nguồn màn hình')

  const thumbSize = source.thumbnail.getSize()
  const scaleX = thumbSize.width / logicalW
  const scaleY = thumbSize.height / logicalH

  const crop = {
    x: Math.round(bounds.x * scaleX),
    y: Math.round(bounds.y * scaleY),
    width: Math.max(1, Math.round(bounds.width * scaleX)),
    height: Math.max(1, Math.round(bounds.height * scaleY)),
  }

  crop.x = Math.max(0, Math.min(crop.x, thumbSize.width - 1))
  crop.y = Math.max(0, Math.min(crop.y, thumbSize.height - 1))
  crop.width = Math.min(crop.width, thumbSize.width - crop.x)
  crop.height = Math.min(crop.height, thumbSize.height - crop.y)

  const cropped = source.thumbnail.crop(crop)
  return `data:image/png;base64,${cropped.toPNG().toString('base64')}`
}

function openOverlay() {
  return new Promise((resolve, reject) => {
    const display = screen.getPrimaryDisplay()

    overlayWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreen: true,
      webPreferences: {
        preload: path.join(__dirname, 'overlay-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    })

    overlayWindow.loadFile(path.join(__dirname, 'overlay.html'))

    const cleanup = () => {
      ipcMain.removeListener('overlay-selection', onSelection)
      ipcMain.removeListener('overlay-cancel', onCancel)
    }

    const onSelection = async (_event, bounds) => {
      cleanup()
      overlayWindow?.close()
      overlayWindow = null
      try {
        resolve(await captureRegion(bounds))
      } catch (err) {
        reject(err)
      }
    }

    const onCancel = () => {
      cleanup()
      overlayWindow?.close()
      overlayWindow = null
      reject(new Error('cancelled'))
    }

    ipcMain.on('overlay-selection', onSelection)
    ipcMain.on('overlay-cancel', onCancel)
  })
}

ipcMain.handle('start-capture', async () => {
  mainWindow?.hide()
  try {
    const image = await openOverlay()
    return { success: true, image }
  } catch (err) {
    return { success: false, error: err.message }
  } finally {
    mainWindow?.show()
    mainWindow?.focus()
  }
})

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
