// Re-exported from the neutral shared schema package (G12) so FE and BE
// share one Direction definition. Importers keep using
// `import { Direction } from ".../classes/Enums"` unchanged; the exported
// enum name/values ("GoingOut" | "GoingHome") are identical to before.
export { Direction } from "../../../shared/schemas/direction";
