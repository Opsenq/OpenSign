import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import uploadFile from './uploadFile.js';

import docxtopdf, { upload as docxUpload } from './docxtopdf.js';
import decryptpdf, { upload as decryptUpload } from './decryptpdf.js';
import { deleteUserByAdmin, deleteUserPost } from './deleteAccount/deleteUser.js';
import { deleteUserGet } from './deleteAccount/deleteUserGet.js';
import { deleteUserOtp } from './deleteAccount/deleteUserOtp.js';
import {
  validateToken,
  getCurrentUser,
  getFeatures,
  getRateLimits,
  healthCheck,
  debugToken,
} from './authRoutes.js';

export const app = express();

dotenv.config({ quiet: true });
app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

// Health check (public)
app.get('/health', healthCheck);

// Auth routes for Type-3 integration
app.post('/auth/validate', validateToken);
app.get('/auth/me', getCurrentUser);
app.get('/auth/features', getFeatures);
app.get('/auth/rate-limits', getRateLimits);
app.get('/auth/debug-token', debugToken);

// File operations
app.post('/file_upload', uploadFile);
app.post('/docxtopdf', docxUpload.single('file'), docxtopdf);
app.post('/decryptpdf', decryptUpload.single('file'), decryptpdf);

// Delete account routes (disabled for Type-3 - external control)
// Kept for backward compatibility but should be controlled externally
app.get('/delete-account/:userId', deleteUserGet);
app.post('/delete-account/:userId/otp', deleteUserOtp);
app.post('/delete-account/:userId', deleteUserPost);
app.post('/deleteuser/:userId', deleteUserByAdmin);
