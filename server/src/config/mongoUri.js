const MONGO_URI_ALIASES = ["MONGODB_URI", "DATABASE_URL"];

const resolveMongoUri = (env = process.env) => {
  let uri = "";
  if (typeof env.MONGO_URI === "string" && env.MONGO_URI.trim()) {
    uri = env.MONGO_URI.trim();
  } else {
    for (const alias of MONGO_URI_ALIASES) {
      if (typeof env[alias] === "string" && env[alias].trim()) {
        uri = env[alias].trim();
        break;
      }
    }
  }

  if (!uri) {
    return "";
  }
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      "MongoDB connection string must start with mongodb:// or mongodb+srv://."
    );
  }

  env.MONGO_URI = uri;
  return uri;
};

module.exports = { MONGO_URI_ALIASES, resolveMongoUri };
