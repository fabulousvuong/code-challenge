import { z } from 'zod';

const taskStatus = z.enum(['todo', 'in_progress', 'done']);

// Anything Date.parse understands. z.iso.datetime() would reject `2026-05-15`,
// which is hostile for a date-only filter.
const isoDate = z
  .string()
  .min(1)
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');

// Validating the path param up front is what keeps a bad UUID a 400 instead of
// letting Postgres reject it as an invalid input syntax and hitting the 500 arm.
export const taskIdParamSchema = z.object({
  id: z.uuid('id must be a valid UUID'),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5_000).nullable().optional(),
  status: taskStatus.optional(),
  due_date: isoDate.nullable().optional(),
  assignee_id: z.uuid().nullable().optional(),
});

export const updateTaskSchema = createTaskSchema.partial();

export const listTasksQuerySchema = z.object({
  status: taskStatus.optional(),
  // 200-char cap: `q` becomes a leading-wildcard ILIKE, i.e. a full scan of
  // the caller's tasks. Unbounded input is free amplification.
  q: z.string().trim().min(1).max(200).optional(),
  dueBefore: isoDate.optional(),
  dueAfter: isoDate.optional(),
  assigneeId: z.uuid().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
