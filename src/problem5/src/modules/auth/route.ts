import { Router } from 'express';
import { loginSchema } from './schema.js';
import { login } from './service.js';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  res.json(await login(loginSchema.parse(req.body)));
});
