export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'TaskForge API',
    version: '1.0.0',
    description:
      'MongoDB-coordinated multi-process DAG workflow orchestration and job execution platform with typed handlers, renewable fenced leases, failure blocking, subgraph replay, and live SSE.',
  },
  servers: [{ url: '/', description: 'Current host' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
            },
          },
        },
      },
      User: {
        type: 'object',
        required: ['id', 'name', 'email', 'role', 'createdAt'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['ADMIN', 'MEMBER', 'WORKER'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ExecutionLog: {
        type: 'object',
        required: ['timestamp', 'level', 'message'],
        properties: {
          timestamp: { type: 'string', format: 'date-time' },
          level: { type: 'string', enum: ['INFO', 'WARN', 'ERROR'] },
          message: { type: 'string' },
        },
      },
      ExecutionHistoryEntry: {
        type: 'object',
        required: [
          'executionId',
          'attempt',
          'fencingGeneration',
          'workerId',
          'status',
          'startedAt',
          'finishedAt',
          'durationMs',
        ],
        properties: {
          executionId: { type: 'string' },
          attempt: { type: 'integer', minimum: 0 },
          fencingGeneration: { type: 'integer', minimum: 0 },
          workerId: { type: 'string', nullable: true },
          status: {
            type: 'string',
            enum: ['COMPLETED', 'FAILED', 'CANCELLED', 'LEASE_EXPIRED', 'REPLAYED'],
          },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          finishedAt: { type: 'string', format: 'date-time' },
          durationMs: { type: 'integer', minimum: 0, nullable: true },
          errorMessage: { type: 'string' },
        },
      },
      HandlerMetadata: {
        type: 'object',
        required: ['type', 'label', 'description', 'defaultInput'],
        properties: {
          type: {
            type: 'string',
            enum: [
              'project_snapshot',
              'calculate_metrics',
              'aggregate_report',
              'build_report',
              'deterministic_step',
            ],
          },
          label: { type: 'string' },
          description: { type: 'string' },
          defaultInput: { type: 'object' },
        },
      },
      Task: {
        type: 'object',
        required: [
          'id',
          'projectId',
          'title',
          'description',
          'status',
          'priority',
          'dependsOn',
          'handlerType',
          'inputPayload',
          'outputResult',
          'claimedBy',
          'workerId',
          'executionId',
          'fencingGeneration',
          'leaseExpiresAt',
          'startedAt',
          'completedAt',
          'failedAt',
          'lastHeartbeatAt',
          'nextRunAt',
          'failureReason',
          'blockedByTaskId',
          'blockedReason',
          'progress',
          'progressMessage',
          'attempts',
          'maxAttempts',
          'executionLogs',
          'executionHistory',
          'createdAt',
          'updatedAt',
        ],
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          status: {
            type: 'string',
            enum: ['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED'],
          },
          priority: { type: 'integer', minimum: 1, maximum: 10 },
          dependsOn: { type: 'array', maxItems: 50, items: { type: 'string' } },
          handlerType: { type: 'string', nullable: true },
          inputPayload: { type: 'object', nullable: true },
          outputResult: { nullable: true },
          claimedBy: { type: 'string', nullable: true },
          workerId: { type: 'string', nullable: true },
          executionId: { type: 'string', nullable: true },
          fencingGeneration: { type: 'integer', minimum: 0 },
          leaseExpiresAt: { type: 'string', format: 'date-time', nullable: true },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
          failedAt: { type: 'string', format: 'date-time', nullable: true },
          lastHeartbeatAt: { type: 'string', format: 'date-time', nullable: true },
          nextRunAt: { type: 'string', format: 'date-time', nullable: true },
          failureReason: { type: 'string', nullable: true },
          blockedByTaskId: { type: 'string', nullable: true },
          blockedReason: { type: 'string', nullable: true },
          progress: { type: 'integer', minimum: 0, maximum: 100 },
          progressMessage: { type: 'string', nullable: true },
          attempts: { type: 'integer' },
          maxAttempts: { type: 'integer' },
          executionLogs: {
            type: 'array',
            items: { $ref: '#/components/schemas/ExecutionLog' },
          },
          executionHistory: {
            type: 'array',
            items: { $ref: '#/components/schemas/ExecutionHistoryEntry' },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      StatusCounts: {
        type: 'object',
        required: ['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED'],
        properties: {
          PENDING: { type: 'integer' },
          READY: { type: 'integer' },
          RUNNING: { type: 'integer' },
          COMPLETED: { type: 'integer' },
          FAILED: { type: 'integer' },
          BLOCKED: { type: 'integer' },
        },
      },
      Worker: {
        type: 'object',
        required: [
          'workerId',
          'status',
          'hostname',
          'pid',
          'concurrency',
          'activeCount',
          'activeTaskIds',
          'activeProjectIds',
          'completedCount',
          'failedCount',
          'startedAt',
          'lastHeartbeatAt',
          'stoppedAt',
        ],
        properties: {
          workerId: { type: 'string' },
          status: { type: 'string', enum: ['ONLINE', 'SHUTTING_DOWN', 'OFFLINE', 'STALE'] },
          hostname: { type: 'string' },
          pid: { type: 'integer' },
          concurrency: { type: 'integer' },
          activeCount: { type: 'integer' },
          activeTaskIds: { type: 'array', items: { type: 'string' } },
          activeProjectIds: { type: 'array', items: { type: 'string' } },
          completedCount: { type: 'integer' },
          failedCount: { type: 'integer' },
          startedAt: { type: 'string', format: 'date-time' },
          lastHeartbeatAt: { type: 'string', format: 'date-time' },
          stoppedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      QueueHealth: {
        type: 'object',
        required: [
          'pending',
          'readyExecutable',
          'readyPlanningOnly',
          'retryWaiting',
          'running',
          'expiredLeases',
          'completed',
          'failed',
          'blocked',
        ],
        properties: {
          pending: { type: 'integer', minimum: 0 },
          readyExecutable: { type: 'integer', minimum: 0 },
          readyPlanningOnly: { type: 'integer', minimum: 0 },
          retryWaiting: { type: 'integer', minimum: 0 },
          running: { type: 'integer', minimum: 0 },
          expiredLeases: { type: 'integer', minimum: 0 },
          completed: { type: 'integer', minimum: 0 },
          failed: { type: 'integer', minimum: 0 },
          blocked: { type: 'integer', minimum: 0 },
        },
      },
      Report: {
        type: 'object',
        required: [
          'id',
          'projectId',
          'taskId',
          'executionId',
          'title',
          'summary',
          'snapshot',
          'metrics',
          'highlights',
          'recommendations',
          'generatedByWorkerId',
          'createdAt',
          'updatedAt',
        ],
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          taskId: { type: 'string' },
          executionId: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          snapshot: { type: 'object' },
          metrics: { type: 'object' },
          highlights: { type: 'array', items: { type: 'string' } },
          recommendations: { type: 'array', items: { type: 'string' } },
          generatedByWorkerId: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ProjectSummary: {
        type: 'object',
        required: [
          'id',
          'name',
          'description',
          'ownerId',
          'memberCount',
          'currentUserRole',
          'statusCounts',
          'createdAt',
          'updatedAt',
        ],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          ownerId: { type: 'string' },
          memberCount: { type: 'integer' },
          currentUserRole: { type: 'string', enum: ['ADMIN', 'MEMBER', 'WORKER'] },
          statusCounts: { $ref: '#/components/schemas/StatusCounts' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ProjectDetail: {
        type: 'object',
        required: [
          'id',
          'name',
          'description',
          'ownerId',
          'currentUserRole',
          'members',
          'statusCounts',
          'createdAt',
          'updatedAt',
        ],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          ownerId: { type: 'string' },
          currentUserRole: { type: 'string', enum: ['ADMIN', 'MEMBER', 'WORKER'] },
          members: {
            type: 'array',
            items: {
              type: 'object',
              required: ['userId', 'name', 'email', 'role'],
              properties: {
                userId: { type: 'string' },
                name: { type: 'string' },
                email: { type: 'string', format: 'email' },
                role: { type: 'string', enum: ['ADMIN', 'MEMBER', 'WORKER'] },
              },
            },
          },
          statusCounts: { $ref: '#/components/schemas/StatusCounts' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      DagNode: {
        type: 'object',
        required: [
          'id',
          'title',
          'description',
          'status',
          'priority',
          'layer',
          'dependsOn',
          'handlerType',
          'attempts',
          'maxAttempts',
          'claimedBy',
          'workerId',
          'leaseExpiresAt',
          'lastHeartbeatAt',
          'startedAt',
          'completedAt',
          'failedAt',
          'nextRunAt',
          'fencingGeneration',
          'progress',
          'progressMessage',
          'failureReason',
          'blockedByTaskId',
          'blockedReason',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          status: {
            type: 'string',
            enum: ['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED'],
          },
          priority: { type: 'integer', minimum: 1, maximum: 10 },
          layer: { type: 'integer', minimum: 0 },
          dependsOn: { type: 'array', items: { type: 'string' } },
          handlerType: { type: 'string', nullable: true },
          attempts: { type: 'integer' },
          maxAttempts: { type: 'integer' },
          claimedBy: { type: 'string', nullable: true },
          workerId: { type: 'string', nullable: true },
          leaseExpiresAt: { type: 'string', format: 'date-time', nullable: true },
          lastHeartbeatAt: { type: 'string', format: 'date-time', nullable: true },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
          failedAt: { type: 'string', format: 'date-time', nullable: true },
          nextRunAt: { type: 'string', format: 'date-time', nullable: true },
          fencingGeneration: { type: 'integer', minimum: 0 },
          progress: { type: 'integer', minimum: 0, maximum: 100 },
          progressMessage: { type: 'string', nullable: true },
          failureReason: { type: 'string', nullable: true },
          blockedByTaskId: { type: 'string', nullable: true },
          blockedReason: { type: 'string', nullable: true },
        },
      },
      DagResponse: {
        type: 'object',
        required: ['nodes', 'edges', 'topologicalOrder', 'layers'],
        properties: {
          nodes: { type: 'array', items: { $ref: '#/components/schemas/DagNode' } },
          edges: {
            type: 'array',
            items: {
              type: 'object',
              required: ['from', 'to'],
              properties: {
                from: { type: 'string' },
                to: { type: 'string' },
              },
            },
          },
          topologicalOrder: { type: 'array', items: { type: 'string' } },
          layers: {
            type: 'array',
            items: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health/live': {
      get: {
        tags: ['System'],
        summary: 'Liveness probe confirming process responsiveness',
        security: [],
        responses: { '200': { description: 'Process alive' } },
      },
    },
    '/health/ready': {
      get: {
        tags: ['System'],
        summary: 'Readiness probe checking MongoDB connection state',
        security: [],
        responses: {
          '200': { description: 'Service and database ready' },
          '503': { description: 'Database disconnected' },
        },
      },
    },
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check including MongoDB connection state (alias of /health/ready)',
        security: [],
        responses: {
          '200': { description: 'Service and database healthy' },
          '503': { description: 'Database disconnected' },
        },
      },
    },
    '/api/handlers': {
      get: {
        tags: ['Handlers'],
        summary: 'List registered deterministic task execution handlers and default inputs',
        responses: {
          '200': {
            description: 'Registered handler catalog',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['handlers'],
                  properties: {
                    handlers: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/HandlerMetadata' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a new user',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password'],
                properties: {
                  name: { type: 'string', minLength: 2, maxLength: 80 },
                  email: { type: 'string', format: 'email', maxLength: 160 },
                  password: { type: 'string', minLength: 8, maxLength: 128 },
                  role: { type: 'string', enum: ['MEMBER', 'WORKER'], default: 'MEMBER' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Registered; returns accessToken and sets HttpOnly refresh cookie' },
          '400': { description: 'Validation error' },
          '409': { description: 'Email already exists' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate and obtain JWT pair',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 1, maxLength: 128 },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Authenticated; returns accessToken and sets HttpOnly refresh cookie' },
          '401': { description: 'Invalid credentials' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate HttpOnly refresh cookie and issue a new access token',
        security: [],
        responses: {
          '200': { description: 'New access token issued and refresh cookie rotated' },
          '401': { description: 'Missing, invalid, expired, or revoked refresh cookie' },
          '403': { description: 'CSRF origin check rejected' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke refresh cookie token (or all active sessions if cookie absent) and clear cookie',
        responses: {
          '204': { description: 'Logged out' },
          '401': { description: 'Unauthorized' },
          '403': { description: 'CSRF origin check rejected' },
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Get authenticated user profile',
        responses: { '200': { description: 'User profile' } },
      },
    },
    '/api/projects': {
      get: {
        tags: ['Projects'],
        summary: 'List projects the current user belongs to',
        responses: {
          '200': {
            description: 'Projects with task status counts',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['projects'],
                  properties: {
                    projects: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/ProjectSummary' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        tags: ['Projects'],
        summary: 'Create a project (creator becomes owner and ADMIN)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string' },
                  description: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Project created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['project'],
                  properties: { project: { $ref: '#/components/schemas/ProjectDetail' } },
                },
              },
            },
          },
        },
      },
    },
    '/api/projects/{projectId}': {
      get: {
        tags: ['Projects'],
        summary: 'Get project detail and members',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Project detail',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['project'],
                  properties: { project: { $ref: '#/components/schemas/ProjectDetail' } },
                },
              },
            },
          },
          '403': { description: 'Not a project member' },
          '404': { description: 'Project not found' },
        },
      },
      patch: {
        tags: ['Projects'],
        summary: 'Update project (ADMIN only)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', minLength: 2, maxLength: 120 },
                  description: { type: 'string', maxLength: 500 },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Project updated' },
          '400': { description: 'Validation error' },
          '403': { description: 'ADMIN role required' },
          '404': { description: 'Project not found' },
        },
      },
      delete: {
        tags: ['Projects'],
        summary: 'Delete project, tasks, and reports (ADMIN only)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '204': { description: 'Project deleted' } },
      },
    },
    '/api/projects/{projectId}/members': {
      post: {
        tags: ['Projects'],
        summary: 'Add or update project member role by email (ADMIN only)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'role'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  role: { type: 'string', enum: ['ADMIN', 'MEMBER', 'WORKER'] },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Member added or updated' } },
      },
    },
    '/api/projects/{projectId}/members/{userId}': {
      delete: {
        tags: ['Projects'],
        summary: 'Remove member from project (ADMIN only)',
        parameters: [
          { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'userId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Member removed' } },
      },
    },
    '/api/projects/{projectId}/tasks': {
      get: {
        tags: ['Tasks'],
        summary: 'List tasks in a project',
        parameters: [
          { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'status',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED'],
            },
          },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['priority', 'createdAt'] } },
        ],
        responses: { '200': { description: 'Tasks list' } },
      },
      post: {
        tags: ['Tasks'],
        summary: 'Create task with optional DAG dependencies and execution handler (ADMIN or MEMBER)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['title'],
                properties: {
                  title: { type: 'string', minLength: 1, maxLength: 160 },
                  description: { type: 'string', maxLength: 1000 },
                  priority: { type: 'integer', minimum: 1, maximum: 10, default: 5 },
                  maxAttempts: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
                  dependsOn: { type: 'array', maxItems: 50, items: { type: 'string' } },
                  handlerType: { type: 'string', nullable: true },
                  inputPayload: { type: 'object', nullable: true },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Task created' },
          '400': { description: 'Invalid dependency, handler input, or cyclic graph' },
        },
      },
    },
    '/api/projects/{projectId}/dag': {
      get: {
        tags: ['DAG'],
        summary: 'Get DAG nodes, edges, topological order, and execution layers',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'DAG graph structure',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DagResponse' },
              },
            },
          },
          '403': { description: 'Not a project member' },
          '404': { description: 'Project not found' },
        },
      },
    },
    '/api/projects/{projectId}/dag/reconcile': {
      post: {
        tags: ['DAG'],
        summary: 'Reconcile readiness and failure blocking from authoritative MongoDB state',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Unlocked and newly blocked tasks',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['unlockedTasks', 'blockedTasks'],
                  properties: {
                    unlockedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                    blockedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                  },
                },
              },
            },
          },
          '403': { description: 'Not a project member' },
          '404': { description: 'Project not found' },
          '409': { description: 'Graph busy or project deleting' },
        },
      },
    },
    '/api/projects/{projectId}/workers': {
      get: {
        tags: ['Operations'],
        summary: 'List registered worker processes and project queue health metrics',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Worker registry and queue health summary',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['workers', 'queueHealth', 'workerStaleMs'],
                  properties: {
                    workers: { type: 'array', items: { $ref: '#/components/schemas/Worker' } },
                    queueHealth: { $ref: '#/components/schemas/QueueHealth' },
                    workerStaleMs: { type: 'integer' },
                  },
                },
              },
            },
          },
          '403': { description: 'Not a project member' },
        },
      },
    },
    '/api/projects/{projectId}/reports': {
      get: {
        tags: ['Operations'],
        summary: 'List persisted workflow reports generated by build_report tasks',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Persisted report artifacts',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['reports'],
                  properties: {
                    reports: { type: 'array', items: { $ref: '#/components/schemas/Report' } },
                  },
                },
              },
            },
          },
          '403': { description: 'Not a project member' },
        },
      },
    },
    '/api/projects/{projectId}/events': {
      get: {
        tags: ['Operations'],
        summary: 'Authenticated Server-Sent Events stream (Authorization Bearer required; no query tokens)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'SSE event stream (text/event-stream)' },
          '401': { description: 'Missing or invalid Bearer token' },
          '403': { description: 'Not a project member' },
          '429': { description: 'Live stream connection limit reached' },
        },
      },
    },
    '/api/projects/{projectId}/jobs/claim': {
      post: {
        tags: ['Jobs'],
        summary: 'Atomically claim the next READY or expired RUNNING task (ADMIN or WORKER)',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  leaseDurationMs: { type: 'integer', minimum: 1000, maximum: 3600000 },
                  workerId: { type: 'string', minLength: 1, maxLength: 80 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Task claimed atomically',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['task'],
                  properties: { task: { $ref: '#/components/schemas/Task' } },
                },
              },
            },
          },
          '204': { description: 'No claimable tasks available' },
        },
      },
    },
    '/api/projects/{projectId}/jobs/recover': {
      post: {
        tags: ['Jobs'],
        summary: 'Run bounded recovery sweep for expired leases, unlock/propagation markers, and stale workers',
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Recovery sweep summary',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: [
                    'requeuedCount',
                    'failedCount',
                    'unlockedCount',
                    'blockedCount',
                    'staleWorkersMarkedOffline',
                  ],
                  properties: {
                    requeuedCount: { type: 'integer', minimum: 0 },
                    failedCount: { type: 'integer', minimum: 0 },
                    unlockedCount: { type: 'integer', minimum: 0 },
                    blockedCount: { type: 'integer', minimum: 0 },
                    staleWorkersMarkedOffline: { type: 'integer', minimum: 0 },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/tasks/{taskId}': {
      get: {
        tags: ['Tasks'],
        summary: 'Get task details, execution output, logs, and history',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Task detail' } },
      },
      patch: {
        tags: ['Tasks'],
        summary: 'Update task fields, handler config, or dependencies with cycle detection',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  title: { type: 'string', minLength: 1, maxLength: 160 },
                  description: { type: 'string', maxLength: 1000 },
                  priority: { type: 'integer', minimum: 1, maximum: 10 },
                  maxAttempts: { type: 'integer', minimum: 1, maximum: 10 },
                  dependsOn: { type: 'array', maxItems: 50, items: { type: 'string' } },
                  handlerType: { type: 'string', nullable: true },
                  inputPayload: { type: 'object', nullable: true },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Task updated' },
          '400': { description: 'Invalid dependency, handler input, or cyclic dependency rejected' },
          '403': { description: 'Insufficient project role' },
          '404': { description: 'Task not found' },
          '409': { description: 'Config/dependencies cannot be edited while RUNNING or COMPLETED' },
        },
      },
      delete: {
        tags: ['Tasks'],
        summary: 'Delete task (ADMIN only; rejected if RUNNING or has dependents)',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '204': { description: 'Task deleted' },
          '403': { description: 'ADMIN role required' },
          '404': { description: 'Task not found' },
          '409': { description: 'Task is RUNNING or has downstream dependents' },
        },
      },
    },
    '/api/tasks/{taskId}/complete': {
      post: {
        tags: ['Jobs'],
        summary: 'Complete a leased RUNNING task and unlock downstream dependents',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  message: { type: 'string', minLength: 1, maxLength: 500 },
                  workerId: { type: 'string', minLength: 1, maxLength: 80 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Task completed and downstream tasks unlocked',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['task', 'unlockedTasks'],
                  properties: {
                    task: { $ref: '#/components/schemas/Task' },
                    unlockedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                  },
                },
              },
            },
          },
          '403': { description: 'ADMIN or WORKER role required' },
          '404': { description: 'Task not found' },
          '409': { description: 'Lease expired, not owned, or task not RUNNING' },
        },
      },
    },
    '/api/tasks/{taskId}/fail': {
      post: {
        tags: ['Jobs'],
        summary: 'Fail a leased RUNNING task (re-queues to READY or marks FAILED and blocks downstream)',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  message: { type: 'string', minLength: 1, maxLength: 500 },
                  workerId: { type: 'string', minLength: 1, maxLength: 80 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Task marked FAILED or re-queued to READY',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['task', 'requeued', 'blockedTasks'],
                  properties: {
                    task: { $ref: '#/components/schemas/Task' },
                    requeued: { type: 'boolean' },
                    blockedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                  },
                },
              },
            },
          },
          '403': { description: 'ADMIN or WORKER role required' },
          '404': { description: 'Task not found' },
          '409': { description: 'Lease expired, not owned, or task not RUNNING' },
        },
      },
    },
    '/api/tasks/{taskId}/retry': {
      post: {
        tags: ['Tasks'],
        summary: 'Manually reset a single FAILED task back to READY (or PENDING if prerequisites incomplete)',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Task reset to READY or PENDING' },
          '403': { description: 'ADMIN or MEMBER role required' },
          '404': { description: 'Task not found' },
          '409': { description: 'Only FAILED tasks can be manually retried' },
        },
      },
    },
    '/api/tasks/{taskId}/replay': {
      post: {
        tags: ['Tasks'],
        summary: 'Replay a FAILED or BLOCKED task and its entire downstream subgraph without rerunning unaffected upstream branches',
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Subgraph reset and eligible root tasks unlocked',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['replayedTasks', 'unlockedTasks'],
                  properties: {
                    replayedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                    unlockedTasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                  },
                },
              },
            },
          },
          '403': { description: 'ADMIN or MEMBER role required' },
          '404': { description: 'Task not found' },
          '409': { description: 'Task not FAILED/BLOCKED or a downstream task is RUNNING' },
        },
      },
    },
  },
} as const;
