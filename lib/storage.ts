import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client, UploadPartCommand,
  paginateListParts, type Part,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const bucket = process.env.S3_BUCKET!;
export const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region: process.env.S3_REGION,
  forcePathStyle: Boolean(process.env.S3_ENDPOINT),
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  // Sem isto o SDK assina um checksum que o navegador não envia.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

// Na demonstração o storage não tem endereço público: o navegador passa pela aplicação (app/storage).
const forBrowser = (url: string) =>
  process.env.STORAGE_VIA_APP ? url.replace(new URL(url).origin, '/storage') : url;

const isMissing = (e: unknown) => {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err.name === 'NoSuchUpload' || err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404;
};

/** Sempre como anexo: conteúdo enviado por terceiros nunca é executado no navegador. */
const attachment = (name: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;

// O anexo fica gravado no objeto e é reforçado na URL, que leva o nome atual do arquivo.
export async function startMultipart(key: string, mime: string, name: string) {
  const r = await s3.send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: mime, ContentDisposition: attachment(name) }));
  return r.UploadId!;
}

export const signPart = async (key: string, uploadId: string, partNumber: number) =>
  forBrowser(await getSignedUrl(s3, new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn: 3600 }));

/** Partes já recebidas, ou null se o multipart não existe mais. */
export async function listParts(key: string, uploadId: string): Promise<Part[] | null> {
  try {
    const parts: Part[] = [];
    for await (const page of paginateListParts({ client: s3 }, { Bucket: bucket, Key: key, UploadId: uploadId })) parts.push(...(page.Parts ?? []));
    return parts;
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

export async function finishMultipart(key: string, uploadId: string, parts: Part[]) {
  await s3.send(new CompleteMultipartUploadCommand({
    Bucket: bucket, Key: key, UploadId: uploadId,
    MultipartUpload: { Parts: parts.map(({ ETag, PartNumber }) => ({ ETag, PartNumber })) },
  }));
}

export async function objectSize(key: string): Promise<number | null> {
  try {
    return (await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))).ContentLength ?? 0;
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

export async function discard(key: string, uploadId: string | null) {
  if (uploadId) await s3.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId })).catch((e) => { if (!isMissing(e)) throw e; });
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Vale 60 segundos. O tipo só é informado na visualização e vem da lista de lib/preview.ts. */
export const signDownload = async (key: string, name: string, type?: string) =>
  forBrowser(await getSignedUrl(s3, new GetObjectCommand({
    Bucket: bucket, Key: key,
    ResponseContentDisposition: attachment(name),
    ...(type && { ResponseContentType: type }),
  }), { expiresIn: 60 }));

export async function readObject(key: string) {
  const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return r.Body as unknown as AsyncIterable<Uint8Array>;
}
