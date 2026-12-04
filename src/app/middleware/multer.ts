import multer from 'multer';


const storage = multer.memoryStorage();

// Allowed upload types and the file extension each one is stored with.
// SVG is not allowed: it can carry scripts.
export const ALLOWED_UPLOAD_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/bmp': '.bmp',
  'application/pdf': '.pdf',
};

const fileFilter = (req: any, file: any, cb: any) => {
  if (ALLOWED_UPLOAD_TYPES[String(file.mimetype).toLowerCase()]) {
    cb(null, true);
  } else {
    cb(new Error('Only images and PDFs are allowed!'), false);
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB limit
});