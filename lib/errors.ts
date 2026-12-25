export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
// 404 também para falta de acesso de leitura: não revela que o item existe.
export const notFound = () => new AppError(404, 'Item não encontrado.');
export const forbidden = () => new AppError(403, 'Você não tem permissão para fazer isso.');
export const conflict = (m: string) => new AppError(409, m);
export const invalid = (m: string) => new AppError(400, m);
