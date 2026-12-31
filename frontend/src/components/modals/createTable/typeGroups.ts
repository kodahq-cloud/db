export interface TypeGroup {
  group: string;
  types: string[];
}

export const MYSQL_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Numeric',
    types: ['INT', 'BIGINT', 'TINYINT', 'SMALLINT', 'MEDIUMINT', 'DECIMAL', 'FLOAT', 'DOUBLE'],
  },
  {
    group: 'String / Text',
    types: ['VARCHAR', 'CHAR', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'TINYTEXT', 'ENUM', 'SET'],
  },
  {
    group: 'Date / Time',
    types: ['DATETIME', 'TIMESTAMP', 'DATE', 'TIME', 'YEAR'],
  },
  {
    group: 'Boolean / Logical',
    types: ['BOOLEAN', 'BIT'],
  },
  {
    group: 'JSON / Binary',
    types: ['JSON', 'BLOB', 'LONGBLOB', 'BINARY', 'VARBINARY'],
  },
];

export const MARIADB_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Numeric',
    types: ['INT', 'BIGINT', 'TINYINT', 'SMALLINT', 'MEDIUMINT', 'DECIMAL', 'FLOAT', 'DOUBLE'],
  },
  {
    group: 'String / Text',
    types: ['VARCHAR', 'CHAR', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'TINYTEXT', 'ENUM', 'SET'],
  },
  {
    group: 'Date / Time',
    types: ['DATETIME', 'TIMESTAMP', 'DATE', 'TIME', 'YEAR'],
  },
  {
    group: 'Boolean / Logical',
    types: ['BOOLEAN', 'BIT'],
  },
  {
    group: 'MariaDB Native (UUID / Network / Vector)',
    types: ['UUID', 'INET4', 'INET6', 'VECTOR'],
  },
  {
    group: 'JSON / Binary',
    types: ['JSON', 'BLOB', 'LONGBLOB', 'BINARY', 'VARBINARY'],
  },
];

export const POSTGRES_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Numeric',
    types: ['INTEGER', 'BIGINT', 'SMALLINT', 'NUMERIC', 'DECIMAL', 'REAL', 'DOUBLE PRECISION', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL', 'MONEY', 'OID'],
  },
  {
    group: 'String / Text',
    types: ['VARCHAR', 'TEXT', 'CHAR', 'CITEXT'],
  },
  {
    group: 'Date / Time',
    types: ['TIMESTAMPTZ', 'TIMESTAMP', 'DATE', 'TIME', 'TIMETZ', 'INTERVAL'],
  },
  {
    group: 'Boolean',
    types: ['BOOLEAN'],
  },
  {
    group: 'JSON / UUID / Binary',
    types: ['JSONB', 'JSON', 'UUID', 'BYTEA'],
  },
  {
    group: 'Network / Geo / Range',
    types: ['INET', 'CIDR', 'MACADDR', 'POINT', 'LINE', 'BOX', 'POLYGON', 'INT4RANGE', 'INT8RANGE', 'NUMRANGE', 'TSRANGE', 'TSTZRANGE', 'DATERANGE', 'TSVECTOR'],
  },
  {
    group: 'Arrays',
    types: ['TEXT[]', 'INTEGER[]', 'BIGINT[]', 'UUID[]', 'JSONB[]'],
  },
  {
    group: 'Vector (pgvector)',
    types: ['vector(1536)', 'vector(768)', 'vector(384)', 'halfvec(1536)', 'sparsevec(1000)', 'bit(1536)'],
  },
];


export const SQLITE_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Standard Types',
    types: ['INTEGER', 'TEXT', 'REAL', 'BLOB', 'NUMERIC'],
  },
  {
    group: 'Common Types',
    types: ['VARCHAR', 'DATETIME', 'BOOLEAN'],
  },
];

export const MSSQL_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Numeric',
    types: ['INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'NUMERIC', 'FLOAT', 'REAL', 'MONEY'],
  },
  {
    group: 'String / Unicode',
    types: ['NVARCHAR', 'VARCHAR', 'NCHAR', 'CHAR', 'TEXT', 'NTEXT'],
  },
  {
    group: 'Date / Time',
    types: ['DATETIME2', 'DATETIME', 'DATETIMEOFFSET', 'DATE', 'TIME'],
  },
  {
    group: 'Boolean / UUID / Binary',
    types: ['BIT', 'UNIQUEIDENTIFIER', 'VARBINARY', 'BINARY'],
  },
];

export const ORACLE_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Numeric',
    types: ['NUMBER', 'INTEGER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE'],
  },
  {
    group: 'String / Text',
    types: ['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'CLOB', 'NCLOB'],
  },
  {
    group: 'Date / Time',
    types: ['DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE'],
  },
  {
    group: 'Binary / RAW',
    types: ['RAW', 'BLOB'],
  },
];

export const CLICKHOUSE_TYPE_GROUPS: TypeGroup[] = [
  {
    group: 'Integer',
    types: [
      'Int8',
      'Int16',
      'Int32',
      'Int64',
      'Int128',
      'Int256',
      'UInt8',
      'UInt16',
      'UInt32',
      'UInt64',
      'UInt128',
      'UInt256',
    ],
  },
  {
    group: 'Float / Decimal',
    types: [
      'Float32',
      'Float64',
      'BFloat16',
      'Decimal',
      'Decimal32',
      'Decimal64',
      'Decimal128',
      'Decimal256',
    ],
  },
  {
    group: 'String / UUID / Enum / IP',
    types: [
      'String',
      'FixedString',
      'UUID',
      'LowCardinality(String)',
      'Enum8',
      'Enum16',
      'IPv4',
      'IPv6',
    ],
  },
  {
    group: 'Date / Time',
    types: ['Date', 'Date32', 'DateTime', 'DateTime64'],
  },
  {
    group: 'Boolean / Complex',
    types: ['Bool', 'JSON', 'Array(String)', 'Array(Float32)', 'Map(String, String)', 'Tuple'],
  },
];

