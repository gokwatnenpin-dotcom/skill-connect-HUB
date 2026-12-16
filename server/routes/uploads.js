import express from 'express';
import multer from 'multer';
import { cloudinaryReady, optimizedAssetUrl, uploadImage } from '../services/cloudinary.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const router = express.Router();

function matchesFileType(buffer, mimeType) {
  if (mimeType === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (mimeType === 'image/gif') return ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6));
  if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') return buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
  if (mimeType === 'video/webm') return buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

export default function uploadRoutes(auth) {
  router.post('/', auth, upload.single('file'), async (req, res) => {
    try {
      const kind = req.body.kind;
      if (!['profile', 'product', 'chat', 'review', 'id', 'proof'].includes(kind)) return res.status(400).json({ message: 'Invalid upload type.' });
      const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime', 'video/webm']);
      if (!req.file || !allowedTypes.has(req.file.mimetype) || !matchesFileType(req.file.buffer, req.file.mimetype)) return res.status(400).json({ message: 'Upload a valid JPEG, PNG, WEBP, GIF, MP4, MOV, or WEBM file.' });
      if (req.file.size > 5 * 1024 * 1024) return res.status(400).json({ message: 'Image must be 5 MB or smaller.' });
      if (!cloudinaryReady()) return res.status(503).json({ message: 'Cloudinary is not configured. Add the Cloudinary environment variables.' });
      const result = await uploadImage(req.file, kind);
      res.status(201).json(kind === 'id' ? { assetId: result.public_id, private: true } : { assetId: result.public_id, url: optimizedAssetUrl(result.public_id, req.file.mimetype), fileType: req.file.mimetype });
    } catch (error) {
      console.error(`Cloudinary upload failed: ${error.message}`);
      res.status(502).json({ message: 'Photo upload failed. Check the Cloudinary configuration.' });
    }
  });
  return router;
}
