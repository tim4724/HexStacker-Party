/// The locked cells currently drawn on one board. A lock usually adds just
/// three or four cells. Clears and garbage can also remove or replace cells.
public struct LockedGrid {
    private var rows: [[Int]] = []
    private var version: Int?
    private var tier: Theme.StyleTier?

    public init() {}

    /// Emit only changed cells. Zero removes a sprite. Changing style restamps
    /// every occupied cell even if the engine's grid version stayed the same.
    public mutating func update(_ grid: [[Int]], version: Int, tier: Theme.StyleTier,
                                apply: (Cell, Int) -> Void) {
        let restyle = self.tier != tier
        guard restyle || self.version != version else { return }
        for row in 0..<max(rows.count, grid.count) {
            let old = row < rows.count ? rows[row] : []
            let new = row < grid.count ? grid[row] : []
            if !restyle && old == new { continue }
            for col in 0..<max(old.count, new.count) {
                let before = col < old.count ? old[col] : 0
                let after = col < new.count ? new[col] : 0
                if before != after || (restyle && after != 0) {
                    apply(Cell(col: col, row: row), after)
                }
            }
        }
        rows = grid
        self.version = version
        self.tier = tier
    }
}
