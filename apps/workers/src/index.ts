import "dotenv/config";

console.log("CareerPing worker service initialized");

const timer = setInterval(() => {}, 60000);

function shutdown() {
  clearInterval(timer);
  process.exit(0);
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
