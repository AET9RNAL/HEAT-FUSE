/**
 * The class icons as paths, because a file gives no control of the outline width. Each path has its origin at the
 * centre of the icon. A hole needs the even-odd rule.
 *
 * @type {Record<string, string>}
 */
export const CLASS_GLYPHS = {
  assault: "M0,-5.08L5.91,5.07H1.15L0,3.39L-1.16,5.07H-5.91Z",
  defender: "M-5.25,-5.25H5.25V5.25H1.31V2.63H-1.31V5.25H-5.25Z",
  marksman:
    "M0,-5.25A5.25,5.25 0 0 0 0,5.25A5.25,5.25 0 0 0 0,-5.25ZM0,-1.53A1.53,1.53 0 0 1 0,1.53A1.53,1.53 0 0 1 0,-1.53Z",
  support: "M2.63,-2.62H5.25V2.63H2.63V5.25H-2.62V2.63H-5.25V-2.62H-2.62V-5.25H2.63Z",
};
