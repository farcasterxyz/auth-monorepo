import type { Config } from "jest";

const jestConfig: Config = {
  testEnvironment: "node",
  testPathIgnorePatterns: ["<rootDir>/dist", "<rootDir>/node_modules"],
  extensionsToTreatAsEsm: [".ts", ".tsx"],
  transform: {
    "^.+\\.(t|j)sx?$": "@swc/jest",
  },
};

export default jestConfig;
