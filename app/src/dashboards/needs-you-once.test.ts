import assert from 'node:assert/strict';
import { test } from 'node:test';
import { oncePerTask } from './needs-you-once';

test('a task both overdue and blocked is counted once, as Overdue; blocked and due soon counts as Blocked (audit M5)', () => {
  const items = [
    { kind: 'approval', link: '#/projects/p/work' },
    { kind: 'overdue', link: '#/projects/p/tasks/a' },
    { kind: 'due_soon', link: '#/projects/p/tasks/b' },
    { kind: 'blocked', link: '#/projects/p/tasks/a' },
    { kind: 'blocked', link: '#/projects/p/tasks/b' },
    { kind: 'blocked', link: '#/projects/p/tasks/c' },
    { kind: 'approval', link: '#/projects/p/work' },
  ];
  const once = oncePerTask(items);
  assert.deepEqual(once.map((i) => `${i.kind}:${i.link.slice(-1)}`), ['approval:k', 'overdue:a', 'blocked:b', 'blocked:c', 'approval:k']);
});

test('items that are not tasks are never merged, and a list without repeats is unchanged', () => {
  const items = [{ kind: 'overdue', link: 'x' }, { kind: 'due_soon', link: 'y' }, { kind: 'question', link: 'x' }];
  assert.deepEqual(oncePerTask(items), items);
});
