import { Router } from './router.js';
import { authRouter } from './auth.js';
import { adminRouter } from './admin.js';
import { memosRouter } from './memos.js';
import { miscRouter } from './misc.js';

export const apiRouter = Router();
apiRouter.use('/auth', authRouter);
apiRouter.use('/', adminRouter);   // /api/org, /api/departments, /api/users
apiRouter.use('/memos', memosRouter);
apiRouter.use('/', miscRouter);    // /api/notifications, /api/dashboard, /api/attachments

apiRouter.use((_req, res) => res.status(404).json({ error: 'API endpoint not found' }));
