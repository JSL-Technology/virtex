const path = '/home/user/virtex/node_modules/';
const { PNG } = require(path + 'pngjs');
const fs = require('fs');
const zx = require(path + '@zxing/library');
const png = PNG.sync.read(fs.readFileSync(process.argv[2]));
const lum = new Uint8ClampedArray(png.width * png.height);
for (let i = 0; i < png.width * png.height; i++) { const r = png.data[i*4], g = png.data[i*4+1], b = png.data[i*4+2]; lum[i] = (r*299 + g*587 + b*114) / 1000; }
const src = new zx.RGBLuminanceSource(lum, png.width, png.height);
const bmp = new zx.BinaryBitmap(new zx.HybridBinarizer(src));
const hints = new Map(); hints.set(zx.DecodeHintType.TRY_HARDER, true); hints.set(zx.DecodeHintType.POSSIBLE_FORMATS, [zx.BarcodeFormat.QR_CODE]);
const reader = new zx.MultiFormatReader(); reader.setHints(hints);
try { console.log(reader.decode(bmp).getText()); } catch (e) { console.log('QR decode failed:', e.message || e); }
