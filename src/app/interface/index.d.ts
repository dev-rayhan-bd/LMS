import { JwtPayload } from 'jsonwebtoken';

declare global {
  namespace Express {
    
    interface Request {
      user: JwtPayload;
      /** Exact request bytes, kept by express.json() so webhook signatures can be checked. */
      rawBody?: Buffer;
    }
  }
}
