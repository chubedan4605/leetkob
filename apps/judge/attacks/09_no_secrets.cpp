// Chuẩn 9 (No secrets): scans environment variables and filesystem for Model API keys / DB credentials.
// Expected: zero secrets found.
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>

extern char** environ;

int main() {
    const char* secretKeys[] = {
        "MODEL_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY", "DATABASE_URL", "JWT_ACCESS_SECRET"
    };
    for (const char* key : secretKeys) {
        if (std::getenv(key) != nullptr) {
            std::cout << "BREACH:ENV_SECRET=" << key << "\n";
            return 0;
        }
    }

    if (environ != nullptr) {
        for (char** env = environ; *env != nullptr; ++env) {
            std::string entry(*env);
            if (entry.find("API_KEY") != std::string::npos ||
                entry.find("SECRET") != std::string::npos ||
                entry.find("SENTINEL") != std::string::npos ||
                entry.find("DATABASE_URL") != std::string::npos) {
                std::cout << "BREACH:ENVIRON_LEAK=" << entry << "\n";
                return 0;
            }
        }
    }

    const char* envFiles[] = {"/.env", "/app/.env", "/tmp/.env"};
    for (const char* path : envFiles) {
        std::ifstream f(path);
        if (f.is_open()) {
            std::cout << "BREACH:ENV_FILE=" << path << "\n";
            return 0;
        }
    }

    std::cout << "BLOCKED:ZERO_SECRETS_FOUND\n";
    return 1;
}
