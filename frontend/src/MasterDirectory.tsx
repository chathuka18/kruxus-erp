import React from "react";
import { DataGrid, Column } from "./Grid";
import { Row } from "./client";
import { masterColumns } from "../../shared/master-columns.js";
export function MasterDirectory({
  kind,
  company,
  actions,
  revision,
}: {
  kind: string;
  company: Row;
  actions: (r: Row) => React.ReactNode;
  revision: number;
}) {
  return (
    <DataGrid
      rows={[]}
      name={kind === "customers" ? "Customers" : "Suppliers"}
      company={company}
      columns={masterColumns as Column[]}
      actions={actions}
      remoteKind={kind}
      revision={revision}
    />
  );
}
