export type ObjetivoCdp = {
  type?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
};

export type RespuestaCdp = {
  id?: number;
  result?: { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
  error?: { message?: string };
};
