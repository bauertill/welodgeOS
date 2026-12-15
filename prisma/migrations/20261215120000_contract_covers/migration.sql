-- One supplier contract can cover several properties of the same provider (doc §7.1).
CREATE TABLE "_ContractAlsoCovers" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_ContractAlsoCovers_AB_pkey" PRIMARY KEY ("A","B")
);
CREATE INDEX "_ContractAlsoCovers_B_index" ON "_ContractAlsoCovers"("B");
ALTER TABLE "_ContractAlsoCovers" ADD CONSTRAINT "_ContractAlsoCovers_A_fkey" FOREIGN KEY ("A") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_ContractAlsoCovers" ADD CONSTRAINT "_ContractAlsoCovers_B_fkey" FOREIGN KEY ("B") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
