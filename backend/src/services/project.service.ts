import { Types } from 'mongoose';
import { Project, type ProjectDocument } from '../models/project.model.js';
import { Task, type TaskStatus } from '../models/task.model.js';
import { User, type Role } from '../models/user.model.js';
import { AppError } from '../utils/errors.js';
import { toObjectId } from '../utils/objectId.js';

export type StatusCounts = Record<TaskStatus, number>;

export interface ProjectMemberView {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export interface ProjectSummaryView {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  memberCount: number;
  currentUserRole: Role;
  statusCounts: StatusCounts;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectDetailView {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  currentUserRole: Role;
  members: ProjectMemberView[];
  statusCounts: StatusCounts;
  createdAt: Date;
  updatedAt: Date;
}

function emptyStatusCounts(): StatusCounts {
  return {
    PENDING: 0,
    READY: 0,
    RUNNING: 0,
    COMPLETED: 0,
    FAILED: 0,
  };
}

interface StatusAggRow {
  _id: { projectId: Types.ObjectId; status: TaskStatus };
  count: number;
}

async function getStatusCountsByProject(
  projectIds: Types.ObjectId[]
): Promise<Map<string, StatusCounts>> {
  const map = new Map<string, StatusCounts>();
  for (const id of projectIds) {
    map.set(id.toString(), emptyStatusCounts());
  }
  if (projectIds.length === 0) {
    return map;
  }

  const rows = await Task.aggregate<StatusAggRow>([
    { $match: { projectId: { $in: projectIds } } },
    {
      $group: {
        _id: { projectId: '$projectId', status: '$status' },
        count: { $sum: 1 },
      },
    },
  ]);

  for (const row of rows) {
    const key = row._id.projectId.toString();
    const counts = map.get(key) ?? emptyStatusCounts();
    counts[row._id.status] = row.count;
    map.set(key, counts);
  }
  return map;
}

export async function assertProjectAccess(
  projectId: string,
  userId: string,
  allowedRoles?: readonly Role[]
): Promise<{ project: ProjectDocument; role: Role }> {
  const oid = toObjectId(projectId, 'projectId');
  const project = await Project.findById(oid);
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const member = project.members.find((m) => m.userId.toString() === userId);
  if (!member) {
    throw new AppError(403, 'FORBIDDEN', 'You are not a member of this project');
  }

  if (allowedRoles && !allowedRoles.includes(member.role)) {
    throw new AppError(
      403,
      'INSUFFICIENT_ROLE',
      `This action requires one of these project roles: ${allowedRoles.join(', ')}`
    );
  }

  return { project, role: member.role };
}

export async function listProjectsForUser(userId: string): Promise<ProjectSummaryView[]> {
  const userOid = toObjectId(userId, 'userId');
  const projects = await Project.find({ 'members.userId': userOid }).sort({ createdAt: -1 });
  const countsMap = await getStatusCountsByProject(projects.map((p) => p._id));

  return projects.map((project) => {
    const member = project.members.find((m) => m.userId.toString() === userId);
    return {
      id: project._id.toString(),
      name: project.name,
      description: project.description,
      ownerId: project.ownerId.toString(),
      memberCount: project.members.length,
      currentUserRole: member?.role ?? 'MEMBER',
      statusCounts: countsMap.get(project._id.toString()) ?? emptyStatusCounts(),
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };
  });
}

async function formatProjectDetail(
  project: ProjectDocument,
  currentUserRole: Role
): Promise<ProjectDetailView> {
  const memberUserIds = project.members.map((m) => m.userId);
  const [users, countsMap] = await Promise.all([
    User.find({ _id: { $in: memberUserIds } }).select('name email'),
    getStatusCountsByProject([project._id]),
  ]);

  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const members: ProjectMemberView[] = project.members.map((member) => {
    const user = userById.get(member.userId.toString());
    return {
      userId: member.userId.toString(),
      name: user?.name ?? 'Unknown User',
      email: user?.email ?? '',
      role: member.role,
    };
  });

  return {
    id: project._id.toString(),
    name: project.name,
    description: project.description,
    ownerId: project.ownerId.toString(),
    currentUserRole,
    members,
    statusCounts: countsMap.get(project._id.toString()) ?? emptyStatusCounts(),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export async function getProjectDetail(
  projectId: string,
  userId: string
): Promise<ProjectDetailView> {
  const { project, role } = await assertProjectAccess(projectId, userId);
  return formatProjectDetail(project, role);
}

export async function createProject(
  userId: string,
  input: { name: string; description: string }
): Promise<ProjectDetailView> {
  const ownerOid = toObjectId(userId, 'userId');
  const project = await Project.create({
    name: input.name,
    description: input.description,
    ownerId: ownerOid,
    members: [{ userId: ownerOid, role: 'ADMIN' }],
  });
  return formatProjectDetail(project, 'ADMIN');
}

export async function updateProject(
  projectId: string,
  userId: string,
  input: { name?: string; description?: string }
): Promise<ProjectDetailView> {
  const { project, role } = await assertProjectAccess(projectId, userId, ['ADMIN']);
  if (input.name !== undefined) {
    project.name = input.name;
  }
  if (input.description !== undefined) {
    project.description = input.description;
  }
  await project.save();
  return formatProjectDetail(project, role);
}

export async function deleteProject(projectId: string, userId: string): Promise<void> {
  const { project } = await assertProjectAccess(projectId, userId, ['ADMIN']);
  await Task.deleteMany({ projectId: project._id });
  await Project.deleteOne({ _id: project._id });
}

export async function addOrUpdateProjectMember(
  projectId: string,
  userId: string,
  input: { email: string; role: Role }
): Promise<ProjectDetailView> {
  const { project, role } = await assertProjectAccess(projectId, userId, ['ADMIN']);
  const targetUser = await User.findOne({ email: input.email });
  if (!targetUser) {
    throw new AppError(404, 'USER_NOT_FOUND', `No user found with email "${input.email}"`);
  }

  const targetIdStr = targetUser._id.toString();
  if (project.ownerId.toString() === targetIdStr && input.role !== 'ADMIN') {
    throw new AppError(400, 'CANNOT_DEMOTE_OWNER', 'The project owner must remain an ADMIN');
  }

  // Atomic update-or-insert prevents duplicate member rows under concurrent requests.
  let updated = await Project.findOneAndUpdate(
    { _id: project._id, 'members.userId': targetUser._id },
    { $set: { 'members.$.role': input.role } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    updated = await Project.findOneAndUpdate(
      { _id: project._id, 'members.userId': { $ne: targetUser._id } },
      { $push: { members: { userId: targetUser._id, role: input.role } } },
      { returnDocument: 'after' }
    );
  }

  if (!updated) {
    // Another concurrent call just inserted this user; update their role atomically.
    updated = await Project.findOneAndUpdate(
      { _id: project._id, 'members.userId': targetUser._id },
      { $set: { 'members.$.role': input.role } },
      { returnDocument: 'after' }
    );
  }

  if (!updated) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  return formatProjectDetail(updated, role);
}

export async function removeProjectMember(
  projectId: string,
  userId: string,
  targetUserId: string
): Promise<ProjectDetailView> {
  const { project, role } = await assertProjectAccess(projectId, userId, ['ADMIN']);
  if (project.ownerId.toString() === targetUserId) {
    throw new AppError(400, 'CANNOT_REMOVE_OWNER', 'The project owner cannot be removed');
  }

  const targetOid = toObjectId(targetUserId, 'userId');
  const updated = await Project.findOneAndUpdate(
    { _id: project._id, 'members.userId': targetOid },
    { $pull: { members: { userId: targetOid } } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new AppError(404, 'MEMBER_NOT_FOUND', 'User is not a member of this project');
  }

  return formatProjectDetail(updated, role);
}
