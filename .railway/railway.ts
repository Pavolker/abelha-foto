import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "abelha-foto-api";
export default defineRailway(() => {
  const abelhaFotoApi = service("abelha-foto-api", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "server/Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    replicas: { "us-east4-eqdc4a": 1 },
  });

  return project("abelha-foto", {
    variables: { managed: false },
    resources: [abelhaFotoApi],
  });
});
