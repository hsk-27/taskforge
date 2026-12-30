import { Router } from 'express';
import * as projectController from '../controllers/project.controller.js';
import * as taskController from '../controllers/task.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';

export const projectRouter = Router();

projectRouter.use(authenticate);

projectRouter.get('/', projectController.listProjects);
projectRouter.post('/', projectController.createProject);
projectRouter.get('/:projectId', projectController.getProject);
projectRouter.patch('/:projectId', projectController.updateProject);
projectRouter.delete('/:projectId', projectController.deleteProject);

projectRouter.post('/:projectId/members', projectController.addMember);
projectRouter.delete('/:projectId/members/:userId', projectController.removeMember);

projectRouter.get('/:projectId/tasks', taskController.listTasks);
projectRouter.post('/:projectId/tasks', taskController.createTask);
projectRouter.get('/:projectId/dag', taskController.getDag);
projectRouter.post('/:projectId/dag/reconcile', taskController.reconcileDag);

projectRouter.post('/:projectId/jobs/claim', taskController.claimJob);
projectRouter.post('/:projectId/jobs/recover', taskController.recoverLeases);

projectRouter.get('/:projectId/workers', projectController.getProjectWorkers);
projectRouter.get('/:projectId/reports', projectController.listProjectReports);
projectRouter.get('/:projectId/events', projectController.streamProjectEvents);
