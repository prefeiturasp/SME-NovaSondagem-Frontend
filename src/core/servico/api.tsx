import axios from "axios";
import type {
  InternalAxiosRequestConfig,
  AxiosResponse,
  AxiosInstance,
} from "axios";
import { getApiUrl } from "../../config";

const baseURL = getApiUrl();

interface TokenResponse {
  apiAToken: string;
}

interface CustomAxiosInstance extends AxiosInstance {
  CancelarRequisicoes: () => void;
}

let CancelToken = axios.CancelToken.source();
const TOKEN_KEY = "nova_sondagem_token";
const TOKEN_PRINCIPAL_KEY = "nova_sondagem_token_principal";

let autenticacaoEmAndamento: Promise<string> | null = null;
let tokenPrincipalEmAndamento: string | null = null;

const apiNovaSondagem = axios.create({ baseURL }) as CustomAxiosInstance;

const autenticar = async (tokenPrincipal: string): Promise<string> => {
  const response = await axios.post<TokenResponse>(
    `${baseURL}/Autenticacao`,
    JSON.stringify(tokenPrincipal),
    {
      headers: {
        "Content-Type": "application/json",
      },
    },
  );

  const novoToken = response.data.apiAToken;

  localStorage.setItem(TOKEN_KEY, novoToken);
  localStorage.setItem(TOKEN_PRINCIPAL_KEY, tokenPrincipal);
  return novoToken;
};

const autenticarUmaVez = (tokenPrincipal: string): Promise<string> => {
  if (autenticacaoEmAndamento && tokenPrincipalEmAndamento === tokenPrincipal)
    return autenticacaoEmAndamento;

  tokenPrincipalEmAndamento = tokenPrincipal;
  autenticacaoEmAndamento = autenticar(tokenPrincipal).finally(() => {
    if (tokenPrincipalEmAndamento === tokenPrincipal) {
      autenticacaoEmAndamento = null;
      tokenPrincipalEmAndamento = null;
    }
  });
  return autenticacaoEmAndamento;
};

const getOuAutenticaToken = async (
  tokenPrincipal?: string,
): Promise<string> => {
  let token = localStorage.getItem(TOKEN_KEY);
  const tokenPrincipalAnterior = localStorage.getItem(TOKEN_PRINCIPAL_KEY);
  if (tokenPrincipal && (!token || tokenPrincipalAnterior !== tokenPrincipal)) {
    token = await autenticarUmaVez(tokenPrincipal);
  }
  if (!token)
    throw new Error(
      "Token inválido - forneça X-Token-Principal na primeira chamada",
    );
  return token;
};

apiNovaSondagem.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const tokenPrincipal = config.headers["X-Token-Principal"] as string;
    const token = await getOuAutenticaToken(tokenPrincipal);
    config.headers.Authorization = `Bearer ${token}`;
    config.cancelToken = CancelToken.token;
    delete config.headers["X-Token-Principal"];
    return config;
  },
  (error) => {
    throw error;
  },
);

apiNovaSondagem.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: any) => {
    if (axios.isCancel(error)) throw error;
    if (error.response?.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_PRINCIPAL_KEY);
    }
    throw error;
  },
);

apiNovaSondagem.CancelarRequisicoes = () => {
  CancelToken.cancel("Cancelado");
  CancelToken = axios.CancelToken.source();
};

export default apiNovaSondagem;
