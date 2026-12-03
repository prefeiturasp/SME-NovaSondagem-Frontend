import type { AxiosStatic, InternalAxiosRequestConfig } from "axios";

type ApiModule = typeof import("./api");

const TOKEN_KEY = "nova_sondagem_token";
const TOKEN_PRINCIPAL_KEY = "nova_sondagem_token_principal";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

const criarDeferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("apiNovaSondagem - autenticação", () => {
  let axios: AxiosStatic;
  let api: ApiModule["default"];
  let postSpy: jest.SpyInstance;
  let adapter: jest.Mock;

  const respostaAutenticacao = (tokenPrincipal: string) => ({
    data: { apiAToken: `sondagem-${tokenPrincipal}` },
  });

  const tokenPrincipalEnviado = (indice: number) =>
    JSON.parse(postSpy.mock.calls[indice][1] as string);

  const authorizationEnviado = (indice: number) => {
    const config = adapter.mock.calls[indice][0] as InternalAxiosRequestConfig;
    return config.headers.Authorization;
  };

  beforeEach(() => {
    localStorage.clear();
    jest.resetModules();

    axios = require("axios").default ?? require("axios");
    api = require("./api").default;

    postSpy = jest
      .spyOn(axios, "post")
      .mockImplementation(async (_url: string, body?: unknown) =>
        respostaAutenticacao(JSON.parse(body as string)),
      );

    adapter = jest.fn(async (config: InternalAxiosRequestConfig) => ({
      data: { ok: true },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    }));
    api.defaults.adapter = adapter;
  });

  afterEach(() => {
    postSpy.mockRestore();
  });

  it("deve autenticar quando não houver token em cache e salvar as duas chaves", async () => {
    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } });

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy.mock.calls[0][0]).toMatch(/\/Autenticacao$/);
    expect(tokenPrincipalEnviado(0)).toBe("sgp-A");
    expect(localStorage.getItem(TOKEN_KEY)).toBe("sondagem-sgp-A");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-A");
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-sgp-A");
  });

  it("não deve autenticar novamente quando o token principal for o mesmo do cache", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-cache");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");

    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } });

    expect(postSpy).not.toHaveBeenCalled();
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-cache");
  });

  it("deve autenticar novamente quando o token principal mudar (troca de perfil)", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-sgp-A");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");

    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-B" } });

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(tokenPrincipalEnviado(0)).toBe("sgp-B");
    expect(localStorage.getItem(TOKEN_KEY)).toBe("sondagem-sgp-B");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-B");
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-sgp-B");
  });

  it("deve autenticar novamente quando existir token em cache sem o token principal salvo (cache anterior ao deploy)", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-legado");

    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } });

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-sgp-A");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-A");
  });

  it("deve usar o token em cache quando a chamada não informar X-Token-Principal", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-cache");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");

    await api.get("/Teste");

    expect(postSpy).not.toHaveBeenCalled();
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-cache");
  });

  it("deve rejeitar quando não houver token em cache nem X-Token-Principal", async () => {
    await expect(api.get("/Teste")).rejects.toThrow(
      "Token inválido - forneça X-Token-Principal na primeira chamada",
    );

    expect(postSpy).not.toHaveBeenCalled();
    expect(adapter).not.toHaveBeenCalled();
  });

  it("não deve enviar o header X-Token-Principal para a API", async () => {
    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } });

    const config = adapter.mock.calls[0][0] as InternalAxiosRequestConfig;
    expect(config.headers["X-Token-Principal"]).toBeUndefined();
  });

  it("deve fazer uma única autenticação para requisições paralelas com o mesmo token principal", async () => {
    const deferred = criarDeferred<{ data: { apiAToken: string } }>();
    postSpy.mockImplementation(() => deferred.promise);

    const headers = { "X-Token-Principal": "sgp-A" };
    const requisicoes = Promise.all([
      api.get("/Um", { headers }),
      api.get("/Dois", { headers }),
      api.get("/Tres", { headers }),
    ]);

    await new Promise((r) => setTimeout(r, 0));
    deferred.resolve(respostaAutenticacao("sgp-A"));
    await requisicoes;

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledTimes(3);
    [0, 1, 2].forEach((i) =>
      expect(authorizationEnviado(i)).toBe("Bearer sondagem-sgp-A"),
    );
  });

  it("deve usar o token do perfil novo mesmo se a autenticação do perfil antigo terminar depois", async () => {
    const autenticacaoA = criarDeferred<{ data: { apiAToken: string } }>();
    const autenticacaoB = criarDeferred<{ data: { apiAToken: string } }>();
    postSpy.mockImplementation((_url: string, body?: unknown) =>
      JSON.parse(body as string) === "sgp-A"
        ? autenticacaoA.promise
        : autenticacaoB.promise,
    );

    const requisicaoA = api.get("/A", {
      headers: { "X-Token-Principal": "sgp-A" },
    });
    await new Promise((r) => setTimeout(r, 0));
    const requisicaoB = api.get("/B", {
      headers: { "X-Token-Principal": "sgp-B" },
    });
    await new Promise((r) => setTimeout(r, 0));

    autenticacaoB.resolve(respostaAutenticacao("sgp-B"));
    await requisicaoB;
    autenticacaoA.resolve(respostaAutenticacao("sgp-A"));
    await requisicaoA;

    const configB = adapter.mock.calls.find(
      ([c]) => (c as InternalAxiosRequestConfig).url === "/B",
    )![0] as InternalAxiosRequestConfig;
    expect(configB.headers.Authorization).toBe("Bearer sondagem-sgp-B");

    postSpy.mockImplementation(async (_url: string, body?: unknown) =>
      respostaAutenticacao(JSON.parse(body as string)),
    );
    adapter.mockClear();

    await api.get("/Depois", { headers: { "X-Token-Principal": "sgp-B" } });

    expect(authorizationEnviado(0)).toBe("Bearer sondagem-sgp-B");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-B");
  });

  it("deve manter o cache anterior e permitir nova tentativa quando a autenticação falhar", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-sgp-A");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");
    postSpy.mockRejectedValueOnce(new Error("falha autenticação"));

    await expect(
      api.get("/Teste", { headers: { "X-Token-Principal": "sgp-B" } }),
    ).rejects.toThrow("falha autenticação");

    expect(adapter).not.toHaveBeenCalled();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("sondagem-sgp-A");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-A");

    await api.get("/Teste", { headers: { "X-Token-Principal": "sgp-B" } });

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(authorizationEnviado(0)).toBe("Bearer sondagem-sgp-B");
  });

  it("deve limpar as duas chaves quando a API responder 401", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-sgp-A");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");
    adapter.mockImplementationOnce(async (config: InternalAxiosRequestConfig) => {
      throw new axios.AxiosError(
        "Unauthorized",
        "ERR_BAD_REQUEST",
        config,
        null,
        {
          data: {},
          status: 401,
          statusText: "Unauthorized",
          headers: {},
          config,
        },
      );
    });

    await expect(
      api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } }),
    ).rejects.toMatchObject({ response: { status: 401 } });

    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBeNull();
  });

  it("não deve limpar o cache quando a API responder erro diferente de 401", async () => {
    localStorage.setItem(TOKEN_KEY, "sondagem-sgp-A");
    localStorage.setItem(TOKEN_PRINCIPAL_KEY, "sgp-A");
    adapter.mockImplementationOnce(async (config: InternalAxiosRequestConfig) => {
      throw new axios.AxiosError(
        "Server Error",
        "ERR_BAD_RESPONSE",
        config,
        null,
        {
          data: {},
          status: 500,
          statusText: "Server Error",
          headers: {},
          config,
        },
      );
    });

    await expect(
      api.get("/Teste", { headers: { "X-Token-Principal": "sgp-A" } }),
    ).rejects.toMatchObject({ response: { status: 500 } });

    expect(localStorage.getItem(TOKEN_KEY)).toBe("sondagem-sgp-A");
    expect(localStorage.getItem(TOKEN_PRINCIPAL_KEY)).toBe("sgp-A");
  });
});
