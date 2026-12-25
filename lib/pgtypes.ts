import pg from 'pg';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);
// Datas sem hora ficam como texto AAAA-MM-DD: converter para Date mudaria o dia conforme o fuso.
pg.types.setTypeParser(pg.types.builtins.DATE, String);

export type Query = pg.PoolClient['query'];
