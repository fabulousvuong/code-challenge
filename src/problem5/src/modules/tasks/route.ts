// Express 5 forwards a rejected handler promise to the error middleware on its
// own, so there is no asyncHandler wrapper here.
import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import {
  createTaskSchema,
  listTasksQuerySchema,
  taskIdParamSchema,
  updateTaskSchema,
} from './schema.js';
import { createTask, deleteTask, getTask, listTasks, updateTask } from './service.js';

export const tasksRouter = Router();

// Everything under /tasks needs a valid bearer token.
tasksRouter.use(requireAuth);

tasksRouter.post('/', async (req, res) => {
  const task = await createTask(req.user!.id, createTaskSchema.parse(req.body));
  res.status(201).json(task);
});

tasksRouter.get('/', async (req, res) => {
  res.json(await listTasks(req.user!.id, listTasksQuerySchema.parse(req.query)));
});

tasksRouter.get('/:id', async (req, res) => {
  const { id } = taskIdParamSchema.parse(req.params);
  res.json(await getTask(req.user!.id, id));
});

tasksRouter.patch('/:id', async (req, res) => {
  const { id } = taskIdParamSchema.parse(req.params);
  const task = await updateTask(req.user!.id, id, updateTaskSchema.parse(req.body));
  res.json(task);
});

tasksRouter.delete('/:id', async (req, res) => {
  const { id } = taskIdParamSchema.parse(req.params);
  await deleteTask(req.user!.id, id);
  res.status(204).send();
});
