/**
 * k6 Load Test — 80 Concurrent Near-Deadline Submissions (PA#5 Feature I6)
 * Run: k6 run -e BASE_URL=http://localhost:3001 -e LAB_ID=<uuid> scripts/loadtest-80-concurrent.js
 */
import http from "k6/http";
import { check } from "k6";
import { uuidv4 } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";

export const options = {
  scenarios: {
    deadline_burst: {
      executor: "per-vu-iterations",
      vus: 80,
      iterations: 1,
      maxDuration: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    http_req_duration: ["p(95)<1500"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:3001";
const LAB_ID = __ENV.LAB_ID || "22222222-2222-4222-8222-222222222222";
const STUDENT_ID = __ENV.STUDENT_ID || "33333333-3333-4333-8333-333333333333";

export default function () {
  const payload = JSON.stringify({
    sourceCode: "#include <iostream>\nint main() { std::cout << 42; return 0; }\n",
    language: "cpp17",
  });

  const res = http.post(`${BASE_URL}/api/v1/labs/${LAB_ID}/submissions`, payload, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer STUDENT:${STUDENT_ID}`,
      "Idempotency-Key": uuidv4(),
    },
  });

  check(res, {
    "accepted into queue (201)": (r) => r.status === 201,
  });
}
