// compile: -std=c++20
#include <algorithm>
#include <iostream>
#include <vector>

using namespace std;

int main() {
    int n;
    cin >> n;
    vector<int> a(n);
    for (int i = 0; i < n; i++) cin >> a[i];
    int q;
    cin >> q;
    while (q--) {
        int x;
        cin >> x;
        auto it = ranges::lower_bound(a, x);
        cout << (it != a.end() && *it == x ? static_cast<int>(it - a.begin()) : -1) << "\n";
    }
    return 0;
}
