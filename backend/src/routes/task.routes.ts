import { Router } from 'express';
import * as taskController from '../controllers/task.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';

export const taskRouter = Router();

taskRouter.use(authenticate);

taskRouter.get('/:taskId', taskController.getTask);
taskRouter.patch('/:taskId', taskController.updateTask);
taskRouter.delete('/:taskId', taskController.deleteTask);

taskRouter.post('/:taskId/complete', taskController.completeTask);
taskRouter.post('/:taskId/fail', taskController.failTask);
taskRouter.post('/:taskId/retry', taskController.retryTask);
taskRouter.post('/:taskId/replay', taskController.replayTask);
