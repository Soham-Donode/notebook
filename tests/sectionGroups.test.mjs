import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/sectionGroups.ts', import.meta.url), 'utf8');
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext });
const { groupSections, moveSectionToGroup } = await import(`data:text/javascript,${encodeURIComponent(javascript)}`);

test('sections from older notebooks and sections with missing groups remain visible', () => {
  const sections = [{ id: 'old' }, { id: 'orphan', groupId: 'missing' }, { id: 'member', groupId: 'group' }];
  const { ungrouped, byGroup } = groupSections(sections, [{ id: 'group', name: 'Research' }]);
  assert.deepEqual(ungrouped.map(({ id }) => id), ['old', 'orphan']);
  assert.deepEqual(byGroup.get('group').map(({ id }) => id), ['member']);
});

test('reordering within a group preserves other sections and their positions', () => {
  const sections = [{ id: 'first', groupId: 'group' }, { id: 'solo' }, { id: 'second', groupId: 'group' }];
  const reordered = moveSectionToGroup(sections, [{ id: 'group', name: 'Research' }], 'first', {
    groupId: 'group', rowId: 'second', after: true,
  });
  assert.deepEqual(reordered.map(({ id }) => id), ['second', 'solo', 'first']);
  assert.equal(reordered[1], sections[1]);
});

test('moving between folders and the root keeps section data and inserts relative to the drop row', () => {
  const groups = [{ id: 'drafts', name: 'Drafts' }, { id: 'research', name: 'Research' }];
  const notes = [{ id: 'note' }];
  const sections = [{ id: 'solo' }, { id: 'first', groupId: 'drafts', elements: notes }, { id: 'second', groupId: 'research' }];
  const grouped = moveSectionToGroup(sections, groups, 'first', { groupId: 'research', rowId: 'second' });
  assert.deepEqual(groupSections(grouped, groups).byGroup.get('research').map(({ id }) => id), ['first', 'second']);
  assert.equal(grouped.find(({ id }) => id === 'first').elements, notes);

  const ungrouped = moveSectionToGroup(grouped, groups, 'first', { rowId: 'solo', after: false });
  assert.deepEqual(groupSections(ungrouped, groups).ungrouped.map(({ id }) => id), ['first', 'solo']);
});

test('drops on a folder header append and stale targets leave sections in place', () => {
  const groups = [{ id: 'research', name: 'Research', collapsed: true }];
  const sections = [{ id: 'solo' }, { id: 'member', groupId: 'research' }];
  const moved = moveSectionToGroup(sections, groups, 'solo', { groupId: 'research' });
  assert.deepEqual(groupSections(moved, groups).byGroup.get('research').map(({ id }) => id), ['member', 'solo']);
  assert.equal(moveSectionToGroup(sections, groups, 'solo', { groupId: 'missing' }), sections);
  assert.equal(moveSectionToGroup(sections, groups, 'solo', { groupId: 'research', rowId: 'missing' }), sections);
});
