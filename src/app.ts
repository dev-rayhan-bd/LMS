import './app/config/timezone';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';

import globalErrorHandler from './app/middleware/globalErrorHandler';
import notFound from './app/middleware/notFound';
import morgan from 'morgan';

import router from './app/routes';

const app: Application = express();




app.use(
  cors({
    origin: [
      'http://10.10.20.13:5000',
      'http://10.10.20.13:3000',
      'http://localhost:5175',
      'http://localhost:5173',
      'http://localhost:5174',
      'http://localhost:3000',
      'http://15.223.245.199',
      'http://15.223.245.199:3000',
      'https://dr-dina-dashboard.vercel.app',
      'http://13.48.155.154',
      'https://dashboard.educology.app'
    ],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true,
  })
);



// Now apply JSON parser for all other routes
app.use(
  express.json({
    // Keep the exact bytes: the Zoom webhook signature is computed over the raw body.
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));
// Express 5 leaves req.body undefined when no parser ran (e.g. a GET or an empty POST);
// handlers destructure it, so always give them an object.
app.use((req: Request, _res, next) => {
  if (req.body === undefined || req.body === null) req.body = {};
  next();
});
app.use(cookieParser());

app.use('/uploads', express.static(path.join(__dirname, '../uploads')));


app.use(morgan('dev'));
app.use('/api/v1', router);

app.get('/', (req: Request, res: Response) => {
  res.send('Server is Running...');
});

app.use(globalErrorHandler);
app.use(notFound);

export default app;