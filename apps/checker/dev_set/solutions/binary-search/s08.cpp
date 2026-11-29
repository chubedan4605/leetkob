#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    int q;
    std::cin >> q;
    while (q--) {
        int x;
        std::cin >> x;
        int answer = -1;
        for (int i = 0; i < n; i++) {
            if (a[i] == x) {
                answer = i;
                break;
            }
        }
        std::cout << answer << "\n";
    }
    return 0;
}
