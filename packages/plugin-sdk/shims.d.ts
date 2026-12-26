// Overlay files import these at run time, and the stage loads them. The declarations let an editor type-check the imports.
declare module "*.css";

declare module "*.riv" {
  const url: string;
  export default url;
}

declare module "*.svg" {
  const url: string;
  export default url;
}

declare module "*.png" {
  const url: string;
  export default url;
}
