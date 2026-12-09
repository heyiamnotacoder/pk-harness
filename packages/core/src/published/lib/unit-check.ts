/** Unit problems in words, for the checks of library files and patients. */
import { UnitError } from "../../units/index.ts";

/** The message of a UnitError `read` throws, or null when it throws none. */
export function unitError(read: () => unknown): string | null {
  try {
    read();
    return null;
  } catch (error) {
    if (error instanceof UnitError) return error.message;
    throw error;
  }
}
