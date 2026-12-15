/** Dragging a task between lanes. A private type keeps unrelated drags (files, text) out. */
import type { DragEvent } from 'react';

const DRAG_TYPE = 'application/x-adjutant-task';

export function startTaskDrag(event: DragEvent, taskId: string): void {
  event.dataTransfer.setData(DRAG_TYPE, taskId);
  event.dataTransfer.effectAllowed = 'move';
}

export function isTaskDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(DRAG_TYPE);
}

export function draggedTaskId(event: DragEvent): string {
  return event.dataTransfer.getData(DRAG_TYPE);
}
