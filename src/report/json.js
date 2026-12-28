/** The machine-readable result. Field names are part of the public interface. */
export function toJson(sheet) {
  return {
    version: 1,
    project: sheet.project,
    godot: sheet.godot,
    sizes: sheet.sizes,
    locales: sheet.locales,
    scenes: sheet.scenes,
    summary: {
      pictures: sheet.shots.filter((s) => s.file).length,
      toFix: sheet.groups.filter((g) => !g.pseudoOnly).length,
      onlyPseudo: sheet.groups.filter((g) => g.pseudoOnly).length,
      errors: sheet.shots.filter((s) => s.error).length,
      ignored: sheet.ignored,
    },
    findings: sheet.groups.map((g) => ({
      ...(g.scenes ? { scenes: g.scenes.map((s) => sheet.scenes[s].file), font: g.node, missing: g.missing } : { scene: sheet.scenes[g.scene].file, name: sheet.scenes[g.scene].name, node: g.node }),
      kind: g.kind,
      text: g.text,
      why: g.why,
      pseudoOnly: g.pseudoOnly,
      locales: g.locales,
      sizes: g.sizes.map((s) => sheet.sizes[s].name),
    })),
    sameInEveryLanguage: sheet.hardcoded.map((h) => ({ scene: sheet.scenes[h.scene].file, node: h.node, text: h.text })),
    notes: sheet.notes,
    shots: sheet.shots.map((s) => ({
      scene: sheet.scenes[s.scene].file,
      name: sheet.scenes[s.scene].name,
      locale: s.locale,
      size: sheet.sizes[s.size].name,
      ...(s.error ? { error: s.error } : {}),
      problems: s.problems.map(({ kind, node, type, text, why, rect, other }) => ({ kind, node, type, text, why, rect, ...(other ? { other } : {}) })),
    })),
  };
}
