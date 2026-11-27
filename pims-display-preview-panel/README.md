# PIMS Display Preview Panel

Grafana panel plugin source is built from the shared PIMS Vision display,
Programming, PI binding, and time range modules in `src/`. It receives query
DataFrames from the public dashboard and maps only configured `refId` values
to display bindings. It does not make datasource or SQL requests from the
panel or its Programming iframes.

Build from the repository root with `npm run build:public-panel`.
