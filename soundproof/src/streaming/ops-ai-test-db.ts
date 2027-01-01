import type { Pool, PoolClient } from "pg";

export type PermitCommitFault = "lose_ack" | "rollback";

// Either lose the commit reply or break the connection before issuing COMMIT.
export function faultPermitCommit(pool: Pool, fault: PermitCommitFault): Pick<Pool, "connect"> {
  return {
    connect: (async () => {
      const client = await pool.connect();
      const query = client.query.bind(client);
      let marked = false;
      return {
        release: (destroy?: boolean) => client.release(destroy),
        query: async (sql: string, values?: unknown[]) => {
          if (marked && sql === "COMMIT" && fault === "rollback") throw new Error("Fixture prevented commit.");
          const result = await query(sql, values);
          if (sql.startsWith("INSERT INTO ops_ai_attempts")) marked = !!result.rowCount;
          if (marked && sql === "COMMIT") throw new Error("Fixture lost commit acknowledgement.");
          return result;
        },
      } as PoolClient;
    }) as Pool["connect"],
  };
}
