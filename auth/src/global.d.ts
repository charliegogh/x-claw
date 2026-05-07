declare let process: {
  cwd: () => string;
  env: {
    [key: string]: string;
  };
}

declare module 'cnki-x-jwt' {
  function removeJwt(token: string): void;
  function getJwt(token: string): string | null;
  function addJwt(name: string, token: string, expiresIn: number): void;
  function initJwtManager(params:any): void;
}
