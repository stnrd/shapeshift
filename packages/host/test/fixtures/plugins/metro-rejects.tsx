// RN 0.88.1's Babel preset (and therefore Metro) rejects class static blocks.
// The compiler must reject this too, so nothing works in the Studio that would fail in Export.
export class Registry {
  static items: string[] = []
  static { Registry.items.push('init') }
}
