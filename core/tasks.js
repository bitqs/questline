'use strict';
// tasks — one todo list from either of Claude Code's todo tool families.
// TodoWrite sends the whole list each call, but current Claude Code disables it
// by default "in favor of TaskCreate, TaskGet, TaskList, and TaskUpdate"
// (tools reference). Those send one delta per call, so the full list is rebuilt
// here from the previous one. Pure; never throws on odd payloads.
//
//   TaskCreate  in {subject, description, activeForm}   out {task: {id, subject}}
//   TaskUpdate  in {taskId, status?, subject?, activeForm?, owner?, ...}
//               out {success, taskId, updatedFields, statusChange?}
//   status: pending | in_progress | completed | deleted (removes the task)

/** @typedef {{ id?: string, content?: unknown, status?: unknown, activeForm?: unknown, [k: string]: unknown }} TodoItem */

const STATUSES = new Set(['pending', 'in_progress', 'completed']);
const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate']);

/** @param {unknown} v @returns {v is Record<string, any>} */
function isObj(v) { return Boolean(v && typeof v === 'object' && !Array.isArray(v)); }

/** True for the delta-style tools whose list lives on the snapshot.
 *  @param {unknown} tool @returns {boolean} */
function isTaskTool(tool) { return TASK_TOOLS.has(String(tool || '')); }

/**
 * The full todo list after this tool call, or null when the call is not a
 * (successful) todo update.
 * @param {{ tool_name?: unknown, tool_input?: unknown, tool_response?: unknown, hook_event_name?: unknown } | null | undefined} p
 * @param {unknown} prev the list as last seen (snap.taskList for Task tools)
 * @returns {TodoItem[] | null}
 */
function fromPayload(p, prev) {
  if (!p || p.hook_event_name === 'PostToolUseFailure') return null;
  const tool = String(p.tool_name || '');
  const input = isObj(p.tool_input) ? p.tool_input : {};
  const resp = isObj(p.tool_response) ? p.tool_response : {};
  if (tool === 'TodoWrite') {
    return Array.isArray(input.todos) ? input.todos.filter(isObj) : null;
  }
  if (!isTaskTool(tool) || resp.success === false) return null;
  /** @type {TodoItem[]} */
  const list = (Array.isArray(prev) ? prev : []).filter(isObj).map((t) => ({ ...t }));
  if (tool === 'TaskCreate') {
    const task = isObj(resp.task) ? resp.task : {};
    const id = task.id != null ? String(task.id) : String(list.length + 1);
    if (list.some((t) => String(t.id) === id)) return list; // replayed call
    list.push({ id, content: String(input.subject ?? task.subject ?? ''), status: 'pending',
      activeForm: input.activeForm != null ? String(input.activeForm) : undefined });
    return list;
  }
  // TaskUpdate
  if (input.taskId == null) return null;
  const id = String(input.taskId);
  let i = list.findIndex((t) => String(t.id) === id);
  if (input.status === 'deleted') {
    if (i >= 0) list.splice(i, 1);
    return list;
  }
  if (i < 0) { // created before Slime saw it (plugin installed mid-session, resume)
    list.push({ id, content: `#${id}`, status: 'pending' });
    i = list.length - 1;
  }
  const t = list[i];
  if (typeof input.status === 'string' && STATUSES.has(input.status)) t.status = input.status;
  if (typeof input.subject === 'string') t.content = input.subject;
  if (typeof input.activeForm === 'string') t.activeForm = input.activeForm;
  return list;
}

module.exports = { fromPayload, isTaskTool };
