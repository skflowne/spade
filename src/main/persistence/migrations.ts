import { AGENT_ENTITY } from '../../shared/builtinEntities'

// Upgrades a persisted document by exactly one format version. The runner stamps the new
// `version` on the result; the migration rewrites everything else, nested records included.
export type DocumentMigration = {
  fromVersion: number
  migrate(document: Record<string, unknown>): Record<string, unknown>
}

export type DocumentMigrations = {
  index?: readonly DocumentMigration[]
  canvas?: readonly DocumentMigration[]
}

// Format 2 is the first one ever persisted. Every record carries the format version, so each step
// restamps the nested records it rewrites.
export const APP_INDEX_MIGRATIONS: readonly DocumentMigration[] = [
  // Format 3 changed only canvases; the index's records only take the new version.
  { fromVersion: 2, migrate: (document) => ({ ...document, projects: restamp(document.projects, 3) }) },
  // Format 4 also changed only canvases.
  { fromVersion: 3, migrate: (document) => ({ ...document, projects: restamp(document.projects, 4) }) },
  // Format 5 also changed only canvases.
  { fromVersion: 4, migrate: (document) => ({ ...document, projects: restamp(document.projects, 5) }) }
]

export const CANVAS_MIGRATIONS: readonly DocumentMigration[] = [
  {
    // Format 3: reconciliation no longer adds delegated agent nodes, so the list of resources it must not
    // add back is gone. Activity actors are unchanged: a null agent node is new in format 3.
    fromVersion: 2,
    migrate: (document) => {
      const migrated: Record<string, unknown> = {
        ...document,
        nodes: restamp(document.nodes, 3),
        edges: restamp(document.edges, 3),
        workspaces: restamp(document.workspaces, 3)
      }
      delete migrated.dismissedResources
      return migrated
    }
  },
  {
    // Format 4: pane expansion is a global setting only; agent nodes drop their per-conversation override.
    fromVersion: 3,
    migrate: (document) => ({
      ...document,
      nodes: restamp(withoutExpansionOverride(document.nodes), 4),
      edges: restamp(document.edges, 4),
      workspaces: restamp(document.workspaces, 4)
    })
  },
  {
    // Format 5: SPADE adopts the Paseo agents of a project's root, so the canvas again records the resources
    // whose node was removed, which SPADE must not add back. Nothing was recorded before.
    fromVersion: 4,
    migrate: (document) => ({
      ...document,
      nodes: restamp(document.nodes, 5),
      edges: restamp(document.edges, 5),
      workspaces: restamp(document.workspaces, 5),
      dismissedResources: []
    })
  }
]

function withoutExpansionOverride(nodes: unknown): unknown {
  if (!Array.isArray(nodes)) return nodes
  return nodes.map((node: unknown) => {
    if (!isRecord(node) || node.entityType !== AGENT_ENTITY || !isRecord(node.config) || !('expansion' in node.config)) return node
    const config = { ...node.config }
    delete config.expansion
    return { ...node, config }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Leaves a value that is not a list of records for validation to reject.
function restamp(records: unknown, version: number): unknown {
  if (!Array.isArray(records)) return records
  return records.map((record: unknown) =>
    isRecord(record) ? { ...record, version } : record
  )
}

export function hasMigrationPath(
  migrations: readonly DocumentMigration[],
  fromVersion: number,
  toVersion: number
): boolean {
  for (let version = fromVersion; version < toVersion; version += 1) {
    if (!migrations.some((migration) => migration.fromVersion === version)) return false
  }
  return true
}

// Callers check `hasMigrationPath` first.
export function migrateDocument(
  document: Record<string, unknown>,
  migrations: readonly DocumentMigration[],
  toVersion: number
): Record<string, unknown> {
  let current = document
  for (let version = current.version as number; version < toVersion; version += 1) {
    const migration = migrations.find((candidate) => candidate.fromVersion === version)
    if (!migration) throw new Error(`No migration from format ${version}`)
    current = { ...migration.migrate(current), version: version + 1 }
  }
  return current
}
