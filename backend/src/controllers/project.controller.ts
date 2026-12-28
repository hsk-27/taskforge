import type { Request, Response } from 'express';
import { getAuthUser } from '../middleware/auth.middleware.js';
import * as projectService from '../services/project.service.js';
import {
  addMemberSchema,
  createProjectSchema,
  projectIdParamSchema,
  projectMemberParamSchema,
  updateProjectSchema,
} from '../validators/schemas.js';

export async function listProjects(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const projects = await projectService.listProjectsForUser(user.id);
  res.status(200).json({ projects });
}

export async function createProject(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const input = createProjectSchema.parse(req.body);
  const project = await projectService.createProject(user.id, input);
  res.status(201).json({ project });
}

export async function getProject(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = projectIdParamSchema.parse(req.params);
  const project = await projectService.getProjectDetail(projectId, user.id);
  res.status(200).json({ project });
}

export async function updateProject(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = projectIdParamSchema.parse(req.params);
  const input = updateProjectSchema.parse(req.body);
  const project = await projectService.updateProject(projectId, user.id, input);
  res.status(200).json({ project });
}

export async function deleteProject(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = projectIdParamSchema.parse(req.params);
  await projectService.deleteProject(projectId, user.id);
  res.status(204).send();
}

export async function addMember(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId } = projectIdParamSchema.parse(req.params);
  const input = addMemberSchema.parse(req.body);
  const project = await projectService.addOrUpdateProjectMember(projectId, user.id, input);
  res.status(200).json({ project });
}

export async function removeMember(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const { projectId, userId } = projectMemberParamSchema.parse(req.params);
  const project = await projectService.removeProjectMember(projectId, user.id, userId);
  res.status(200).json({ project });
}
