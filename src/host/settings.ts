/**
 * Reading live settings.
 *
 * `.volatile()` fields resolve to getter objects, not plain values, so a settings edit
 * applies without remounting the plugin. Host code reads through the getter on every
 * call and tolerates plain values (tests, older schemastery).
 */

/** One live-editable settings field. */
export interface LiveField<T> {
  get(): T
}

/** A settings field: plain value or live getter. */
export type ConfigField<T> = T | LiveField<T>

/**
 * Read one settings field.
 * @param field - plain value, live getter, or `undefined`.
 * @param fallback - used when the field is absent, the getter throws, or the guard fails.
 * @param guard - optional type guard for the resolved value.
 * @returns the current value.
 */
export function readField<T>(field: ConfigField<T> | undefined, fallback: T, guard?: (value: unknown) => value is T): T {
  let current: unknown = field
  if (field !== undefined && typeof field === 'object' && field !== null && typeof (field as LiveField<T>).get === 'function') {
    try {
      current = (field as LiveField<T>).get()
    } catch {
      return fallback
    }
  }
  if (current === undefined) return fallback
  if (guard !== undefined && !guard(current)) return fallback
  return current as T
}
