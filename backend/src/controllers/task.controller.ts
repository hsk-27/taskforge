import type { Request, Response } from 'express';
import { getAuthUser } from '../middleware/auth.middleware.js';
import { parseInput } from '../utils/validate.js';
import * as taskService from '../services/task.service.js';
import {
  claimJobSchema,
  completeTaskSchema,
  createTaskSchema,
  failTaskSchema,
  listTasksQuerySchema,
  projectIdParamSchema,
  taskIdParamSchema,
  updateTaskSchema,
} from '../validators/schemas.js';

export async function listTasks(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const query = parseInput(listTasksQuerySchema, req.query);
  const tasks = await taskService.listTasks(projectId, user.id, query);
  res.status(200).json({ tasks });
}

export async function createTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const input = parseInput(createTaskSchema, req.body);
  const task = await taskService.createTask(projectId, user.id, input);
  res.status(201).json({ task });
}

export async function getDag(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const dag = await taskService.getProjectDag(projectId, user.id);
  res.status(200).json(dag);
}

export async function reconcileDag(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const result = await taskService.reconcileDag(projectId, user.id);
  res.status(200).json(result);
}

export async function claimJob(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const input = parseInput(claimJobSchema, req.body);
  const task = await taskService.claimNextJob(projectId, user.id, input);
  if (!task) {
    res.status(204).send();
    return;
  }
  res.status(200).json({ task });
}

export async function recoverLeases(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = parseInput(projectIdParamSchema, req.params);
  const result = await taskService.recoverExpiredLeases(projectId, user.id);
  res.status(200).json(result);
}

export async function getTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  const task = await taskService.getTaskById(taskId, user.id);
  res.status(200).json({ task });
}

export async function updateTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  const input = parseInput(updateTaskSchema, req.body);
  const task = await taskService.updateTask(taskId, user.id, input);
  res.status(200).json({ task });
}

export async function deleteTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  await taskService.deleteTask(taskId, user.id);
  res.status(204).send();
}

export async function completeTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  const input = parseInput(completeTaskSchema, req.body);
  const result = await taskService.completeTask(taskId, user.id, input);
  res.status(200).json(result);
}

export async function failTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  const input = parseInput(failTaskSchema, req.body);
  const result = await taskService.failTask(taskId, user.id, input);
  res.status(200).json(result);
}

export async function retryTask(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { taskId } = parseInput(taskIdParamSchema, req.params);
  const task = await taskService.retryFailedTask(taskId, user.id);
  res.status(200).json({ task });
}
