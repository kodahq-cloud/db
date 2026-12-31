import React from 'react';
import { ConnectionConfig } from '../../../types/domain';
import { RedisAddKeyModal } from '../../modals/RedisAddKeyModal';
import { RedisFlushModal } from '../../modals/RedisFlushModal';
import { RedisInfoModal } from '../../modals/RedisInfoModal';
import { RedisPubSubModal } from '../../modals/RedisPubSubModal';
import { RedisStreamJsonModal } from '../../modals/RedisStreamJsonModal';
import { QdrantInfoModal } from '../../modals/QdrantInfoModal';
import { QdrantBatchOpsModal } from '../../modals/QdrantBatchOpsModal';
import { QdrantCloneModal } from '../../modals/QdrantCloneModal';
import { ElasticsearchInfoModal } from '../../modals/ElasticsearchInfoModal';
import { ElasticsearchBatchOpsModal } from '../../modals/ElasticsearchBatchOpsModal';
import { ElasticsearchReindexModal } from '../../modals/ElasticsearchReindexModal';
import { MongoAggregationModal } from '../../modals/MongoAggregationModal';
import { MongoBatchOpsModal } from '../../modals/MongoBatchOpsModal';
import { MongoCloneCollectionModal } from '../../modals/MongoCloneCollectionModal';
import { MongoInfoModal } from '../../modals/MongoInfoModal';
import { MongoGridFSModal } from '../../modals/MongoGridFSModal';
import { MongoChangeStreamModal } from '../../modals/MongoChangeStreamModal';
import { PgVectorIndexModal } from '../../modals/PgVectorIndexModal';
import { MariaDbSequenceModal } from '../../modals/MariaDbSequenceModal';
import { MySqlEventModal } from '../../modals/MySqlEventModal';
import { ClickHousePartsModal } from '../../modals/ClickHousePartsModal';
import { SqliteInfoModal } from '../../modals/SqliteInfoModal';

export interface ExplorerDriverModalsProps {
  connections: ConnectionConfig[];
  openTab: (tab: any) => void;
  handleRefreshConnection: (connId: string) => void;
  handleRefreshDatabase: (connId: string, dbName: string) => void;
  fetchQdrantAliases: (connId: string) => void;
  fetchESAliases: (connId: string) => void;
  clickhousePartsModal: any;
  esBatchOpsModal: any;
  esInfoModal: any;
  esReindexModal: any;
  mariaDbSequenceModal: any;
  mongoAggModal: any;
  mongoBatchOpsModal: any;
  mongoCloneModal: any;
  mongoGridFSModal: any;
  mongoInfoModal: any;
  mongoTailModal: any;
  mysqlEventModal: any;
  pgVectorIndexModal: any;
  qdrantBatchOpsModal: any;
  qdrantCloneModal: any;
  qdrantInfoModal: any;
  redisAddKeyModal: any;
  redisFlushModal: any;
  redisInfoModal: any;
  redisPubSubModal: any;
  redisStreamJsonModal: any;
  sqliteInfoModal: any;
  setClickhousePartsModal: React.Dispatch<React.SetStateAction<any>>;
  setEsBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setEsInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setEsReindexModal: React.Dispatch<React.SetStateAction<any>>;
  setMariaDbSequenceModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoAggModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoCloneModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoGridFSModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoTailModal: React.Dispatch<React.SetStateAction<any>>;
  setMysqlEventModal: React.Dispatch<React.SetStateAction<any>>;
  setPgVectorIndexModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantCloneModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisAddKeyModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisFlushModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisPubSubModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisStreamJsonModal: React.Dispatch<React.SetStateAction<any>>;
  setSqliteInfoModal: React.Dispatch<React.SetStateAction<any>>;
}

export const ExplorerDriverModals: React.FC<ExplorerDriverModalsProps> = ({
  connections,
  openTab,
  handleRefreshConnection,
  handleRefreshDatabase,
  fetchQdrantAliases,
  fetchESAliases,
  clickhousePartsModal,
  esBatchOpsModal,
  esInfoModal,
  esReindexModal,
  mariaDbSequenceModal,
  mongoAggModal,
  mongoBatchOpsModal,
  mongoCloneModal,
  mongoGridFSModal,
  mongoInfoModal,
  mongoTailModal,
  mysqlEventModal,
  pgVectorIndexModal,
  qdrantBatchOpsModal,
  qdrantCloneModal,
  qdrantInfoModal,
  redisAddKeyModal,
  redisFlushModal,
  redisInfoModal,
  redisPubSubModal,
  redisStreamJsonModal,
  sqliteInfoModal,
  setClickhousePartsModal,
  setEsBatchOpsModal,
  setEsInfoModal,
  setEsReindexModal,
  setMariaDbSequenceModal,
  setMongoAggModal,
  setMongoBatchOpsModal,
  setMongoCloneModal,
  setMongoGridFSModal,
  setMongoInfoModal,
  setMongoTailModal,
  setMysqlEventModal,
  setPgVectorIndexModal,
  setQdrantBatchOpsModal,
  setQdrantCloneModal,
  setQdrantInfoModal,
  setRedisAddKeyModal,
  setRedisFlushModal,
  setRedisInfoModal,
  setRedisPubSubModal,
  setRedisStreamJsonModal,
  setSqliteInfoModal
}) => (
  <>
      {/* Redis Modals */}
      <RedisAddKeyModal
        isOpen={redisAddKeyModal.isOpen}
        onClose={() => setRedisAddKeyModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={redisAddKeyModal.connectionId}
        database={redisAddKeyModal.database}
        onSuccess={() => {
          handleRefreshDatabase(redisAddKeyModal.connectionId, redisAddKeyModal.database);
        }}
      />

      <RedisFlushModal
        isOpen={redisFlushModal.isOpen}
        onClose={() => setRedisFlushModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={redisFlushModal.connectionId}
        database={redisFlushModal.database}
        mode={redisFlushModal.mode}
        onSuccess={() => {
          if (redisFlushModal.mode === 'FLUSHALL') {
            handleRefreshConnection(redisFlushModal.connectionId);
          } else {
            handleRefreshDatabase(redisFlushModal.connectionId, redisFlushModal.database);
          }
        }}
      />

      <RedisInfoModal
        isOpen={redisInfoModal.isOpen}
        onClose={() => setRedisInfoModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={redisInfoModal.connectionId}
        connectionName={redisInfoModal.connectionName}
        isReadOnly={Boolean(connections.find((c) => c.id === redisInfoModal.connectionId)?.isReadOnly)}
      />

      <RedisPubSubModal
        isOpen={redisPubSubModal.isOpen}
        onClose={() => setRedisPubSubModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={redisPubSubModal.connectionId}
        connectionName={redisPubSubModal.connectionName}
        isReadOnly={redisPubSubModal.isReadOnly}
      />

      <RedisStreamJsonModal
        isOpen={redisStreamJsonModal.isOpen}
        onClose={() => setRedisStreamJsonModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={redisStreamJsonModal.connectionId}
        database={redisStreamJsonModal.database}
        keyName={redisStreamJsonModal.keyName}
        keyType={redisStreamJsonModal.keyType}
        isReadOnly={redisStreamJsonModal.isReadOnly}
        onChanged={() => {
          if (redisStreamJsonModal.connectionId && redisStreamJsonModal.database) {
            handleRefreshDatabase(redisStreamJsonModal.connectionId, redisStreamJsonModal.database);
          }
        }}
      />

      <QdrantInfoModal
        isOpen={qdrantInfoModal.isOpen}
        onClose={() => setQdrantInfoModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={qdrantInfoModal.connectionId}
        connectionName={qdrantInfoModal.connectionName}
        isReadOnly={Boolean(connections.find((c) => c.id === qdrantInfoModal.connectionId)?.isReadOnly)}
        onAliasesChanged={() => fetchQdrantAliases(qdrantInfoModal.connectionId)}
      />

      <QdrantBatchOpsModal
        isOpen={qdrantBatchOpsModal.isOpen}
        onClose={() => setQdrantBatchOpsModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={qdrantBatchOpsModal.connectionId}
        collectionName={qdrantBatchOpsModal.collectionName}
        onSuccess={() => handleRefreshConnection(qdrantBatchOpsModal.connectionId)}
      />

      <QdrantCloneModal
        isOpen={qdrantCloneModal.isOpen}
        onClose={() => setQdrantCloneModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={qdrantCloneModal.connectionId}
        sourceCollection={qdrantCloneModal.collectionName}
        onCloned={() => handleRefreshConnection(qdrantCloneModal.connectionId)}
      />

      <ElasticsearchInfoModal
        isOpen={esInfoModal.isOpen}
        onClose={() => setEsInfoModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={esInfoModal.connectionId}
        connectionName={esInfoModal.connectionName}
        isReadOnly={Boolean(connections.find((c) => c.id === esInfoModal.connectionId)?.isReadOnly)}
        onAliasesChanged={() => fetchESAliases(esInfoModal.connectionId)}
      />

      <ElasticsearchBatchOpsModal
        isOpen={esBatchOpsModal.isOpen}
        onClose={() => setEsBatchOpsModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={esBatchOpsModal.connectionId}
        indexName={esBatchOpsModal.indexName}
        onSuccess={() => handleRefreshConnection(esBatchOpsModal.connectionId)}
      />

      <ElasticsearchReindexModal
        isOpen={esReindexModal.isOpen}
        onClose={() => setEsReindexModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={esReindexModal.connectionId}
        sourceIndex={esReindexModal.indexName}
        onCompleted={() => handleRefreshConnection(esReindexModal.connectionId)}
      />

      <MongoAggregationModal
        isOpen={mongoAggModal.isOpen}
        onClose={() => setMongoAggModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoAggModal.connectionId}
        database={mongoAggModal.database}
        collectionName={mongoAggModal.collectionName}
        onOpenInConsole={(mql) => {
          openTab({
            id: `mongo-agg-${Date.now()}`,
            type: 'worksheet',
            title: `${mongoAggModal.collectionName} (Agg).mongo.js`,
            connectionId: mongoAggModal.connectionId,
            database: mongoAggModal.database,
            schema: mongoAggModal.database,
            content: mql,
          });
        }}
      />

      <MongoBatchOpsModal
        isOpen={mongoBatchOpsModal.isOpen}
        onClose={() => setMongoBatchOpsModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoBatchOpsModal.connectionId}
        database={mongoBatchOpsModal.database}
        collectionName={mongoBatchOpsModal.collectionName}
        onSuccess={() => handleRefreshDatabase(mongoBatchOpsModal.connectionId, mongoBatchOpsModal.database)}
      />

      <MongoCloneCollectionModal
        isOpen={mongoCloneModal.isOpen}
        onClose={() => setMongoCloneModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoCloneModal.connectionId}
        database={mongoCloneModal.database}
        collectionName={mongoCloneModal.collectionName}
        onSuccess={() => handleRefreshDatabase(mongoCloneModal.connectionId, mongoCloneModal.database)}
      />

      <MongoInfoModal
        isOpen={mongoInfoModal.isOpen}
        onClose={() => setMongoInfoModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoInfoModal.connectionId}
        connectionName={mongoInfoModal.connectionName}
      />

      <SqliteInfoModal
        isOpen={sqliteInfoModal.isOpen}
        onClose={() => setSqliteInfoModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={sqliteInfoModal.connectionId}
        connectionName={sqliteInfoModal.connectionName}
        database={sqliteInfoModal.database}
        isReadOnly={Boolean(connections.find((c) => c.id === sqliteInfoModal.connectionId)?.isReadOnly)}
      />

      <MongoGridFSModal
        isOpen={mongoGridFSModal.isOpen}
        onClose={() => setMongoGridFSModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoGridFSModal.connectionId}
        database={mongoGridFSModal.database}
        bucketPrefix={mongoGridFSModal.bucketPrefix}
        isReadOnly={Boolean(connections.find((c) => c.id === mongoGridFSModal.connectionId)?.isReadOnly)}
      />

      <MongoChangeStreamModal
        isOpen={mongoTailModal.isOpen}
        onClose={() => setMongoTailModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mongoTailModal.connectionId}
        database={mongoTailModal.database}
        collectionName={mongoTailModal.collectionName}
      />

      <PgVectorIndexModal
        isOpen={pgVectorIndexModal.isOpen}
        onClose={() => setPgVectorIndexModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={pgVectorIndexModal.connectionId}
        database={pgVectorIndexModal.database}
        schema={pgVectorIndexModal.schema}
        tableName={pgVectorIndexModal.tableName}
        onOpenInConsole={(sql) => {
          openTab({
            id: `console-pgvec-${Date.now()}`,
            type: 'worksheet',
            title: `${pgVectorIndexModal.tableName} (pgvector Index)`,
            connectionId: pgVectorIndexModal.connectionId,
            driver: 'postgres',
            database: pgVectorIndexModal.database,
            schema: pgVectorIndexModal.schema,
            content: sql,
          });
        }}
      />

      <ClickHousePartsModal
        isOpen={clickhousePartsModal.isOpen}
        onClose={() => setClickhousePartsModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={clickhousePartsModal.connectionId}
        database={clickhousePartsModal.database}
        table={clickhousePartsModal.table}
        isReadOnly={clickhousePartsModal.isReadOnly}
      />

      <MariaDbSequenceModal
        isOpen={mariaDbSequenceModal.isOpen}
        onClose={() => setMariaDbSequenceModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mariaDbSequenceModal.connectionId}
        database={mariaDbSequenceModal.database}
        mode={mariaDbSequenceModal.mode}
        sequenceName={mariaDbSequenceModal.sequenceName}
        onChanged={() => {
          if (mariaDbSequenceModal.connectionId && mariaDbSequenceModal.database) {
            handleRefreshDatabase(mariaDbSequenceModal.connectionId, mariaDbSequenceModal.database);
          }
        }}
        onOpenInConsole={(sql) => {
          openTab({
            id: `console-seq-${Date.now()}`,
            type: 'worksheet',
            title: `${mariaDbSequenceModal.sequenceName || 'sequence'}.sql`,
            connectionId: mariaDbSequenceModal.connectionId,
            driver: 'mariadb',
            database: mariaDbSequenceModal.database,
            schema: mariaDbSequenceModal.database,
            content: sql,
          });
        }}
      />

      <MySqlEventModal
        isOpen={mysqlEventModal.isOpen}
        onClose={() => setMysqlEventModal((prev) => ({ ...prev, isOpen: false }))}
        connectionId={mysqlEventModal.connectionId}
        database={mysqlEventModal.database}
        driver={mysqlEventModal.driver}
        isReadOnly={mysqlEventModal.isReadOnly}
        initialEventName={mysqlEventModal.initialEventName}
        initialTab={mysqlEventModal.initialTab}
        onChanged={() => {
          if (mysqlEventModal.connectionId && mysqlEventModal.database) {
            handleRefreshDatabase(mysqlEventModal.connectionId, mysqlEventModal.database);
          }
        }}
        onOpenInConsole={(sql, title) => {
          openTab({
            id: `console-ev-${Date.now()}`,
            type: 'worksheet',
            title: title || 'event.sql',
            connectionId: mysqlEventModal.connectionId,
            driver: mysqlEventModal.driver,
            database: mysqlEventModal.database,
            schema: mysqlEventModal.database,
            content: sql,
          });
        }}
      />

  </>
);
