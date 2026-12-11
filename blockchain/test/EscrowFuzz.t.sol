// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {CircularPackEscrow} from "../contracts/CircularPackEscrow.sol";
import {MockToken} from "../contracts/MockToken.sol";

contract Actor {
    CircularPackEscrow private immutable escrow;

    constructor(CircularPackEscrow escrow_, MockToken token) {
        escrow = escrow_;
        token.approve(address(escrow_), type(uint256).max);
    }

    function registerPallet(uint256 palletId) external {
        escrow.registerPallet(palletId);
    }

    function createTransfer(uint256 palletId, address to) external returns (bool) {
        try escrow.createTransfer(palletId, to, bytes32("FUZZ")) {
            return true;
        } catch {
            return false;
        }
    }

    function accept(uint256 transferId) external returns (bool) {
        try escrow.acceptTransfer(transferId) {
            return true;
        } catch {
            return false;
        }
    }

    function cancel(uint256 transferId) external returns (bool) {
        try escrow.cancelTransfer(transferId) {
            return true;
        } catch {
            return false;
        }
    }

    function dispute(uint256 transferId, uint8 reason) external returns (bool) {
        try escrow.openDispute(transferId, CircularPackEscrow.DisputeReason(reason), bytes32(0)) {
            return true;
        } catch {
            return false;
        }
    }

    function resolve(uint256 disputeId, uint8 outcome, uint256 amount) external returns (bool) {
        try escrow.resolveDispute(disputeId, CircularPackEscrow.Outcome(outcome), amount) {
            return true;
        } catch {
            return false;
        }
    }
}

contract EscrowFuzzTest {
    uint256 private constant ORGS = 3;
    uint256 private constant PALLETS = 8;
    uint256 private constant STEPS = 60;
    uint256 private constant SUPPLY = 330 ether;

    MockToken private token;
    CircularPackEscrow private escrow;

    Actor[ORGS] private orgs;
    Actor private resolver;
    Actor private outsider;

    mapping(uint256 palletId => address) private originalOwner;

    uint256 private created;
    uint256 private accepted;
    uint256 private cancelled;
    uint256 private disputed;
    uint256[3] private resolvedWith;
    uint256 private rejected;

    function setUp() public {
        token = new MockToken();
        escrow = new CircularPackEscrow(token);

        for (uint256 i = 0; i < ORGS; i++) {
            orgs[i] = new Actor(escrow, token);
            escrow.registerOrganisation(address(orgs[i]), "org");
        }
        resolver = new Actor(escrow, token);
        outsider = new Actor(escrow, token);
        escrow.grantRole(escrow.RESOLVER_ROLE(), address(resolver));

        token.mint(address(orgs[0]), 100 ether);
        token.mint(address(orgs[1]), 200 ether);
        token.mint(address(orgs[2]), 30 ether);

        // Two owners, so that "the receiver is the owner" occurs in both directions.
        for (uint256 id = 1; id <= PALLETS; id++) {
            Actor owner = id <= 6 ? orgs[0] : orgs[1];
            owner.registerPallet(id);
            originalOwner[id] = address(owner);
        }
        _checkInvariants();
    }

    // ------------------------------------------------------------ Fuzz tests

    function testFuzz_invariantsHoldAfterEveryAction(uint256 seed) public {
        for (uint256 i = 0; i < STEPS; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            _randomAction(seed);
            _checkInvariants();
        }
    }

    function test_randomSequencesReachEveryPartOfTheContract() public {
        for (uint256 run = 1; run <= 5; run++) {
            uint256 seed = run;
            for (uint256 i = 0; i < 2 * STEPS; i++) {
                seed = uint256(keccak256(abi.encode(seed, i)));
                _randomAction(seed);
                _checkInvariants();
            }
        }

        require(created >= 20, "transfers were created");
        require(accepted >= 10, "transfers were accepted");
        require(cancelled >= 3, "transfers were cancelled");
        require(disputed >= 5, "disputes were opened");
        require(resolvedWith[0] >= 1, "a dispute was resolved with ReturnToSender");
        require(resolvedWith[1] >= 1, "a dispute was resolved with Reopen");
        require(resolvedWith[2] >= 1, "a dispute was resolved with ForfeitToOwner");
        require(rejected >= 50, "many attempts were rejected");

        uint256 retired = 0;
        for (uint256 id = 1; id <= PALLETS; id++) {
            if (escrow.getPallet(id).status == CircularPackEscrow.PalletStatus.Retired) retired++;
        }
        require(retired >= 1, "a pallet was retired");
        require(escrow.totalLocked() > 0, "deposits are locked at the end");
    }

    function testFuzz_forfeitPaysExactlyTheChosenAmount(uint256 amount) public {
        // orgs[1] holds pallet 1 with a deposit, sends it to orgs[2], who disputes.
        require(orgs[0].createTransfer(1, address(orgs[1])), "create 1");
        require(orgs[1].accept(1), "accept 1");
        require(orgs[1].createTransfer(1, address(orgs[2])), "create 2");
        require(orgs[2].dispute(2, 1), "dispute");

        uint256 deposit = escrow.DEPOSIT_AMOUNT();
        uint256 ownerBefore = token.balanceOf(address(orgs[0]));
        uint256 senderBefore = token.balanceOf(address(orgs[1]));
        uint256 receiverBefore = token.balanceOf(address(orgs[2]));

        bool resolved = resolver.resolve(1, 2, amount);

        if (amount > deposit) {
            require(!resolved, "a forfeit above the deposit must be rejected");
            require(token.balanceOf(address(orgs[0])) == ownerBefore, "owner unchanged");
            require(escrow.totalLocked() == deposit, "deposit still locked");
        } else {
            require(resolved, "a forfeit within the deposit must succeed");
            require(token.balanceOf(address(orgs[0])) == ownerBefore + amount, "owner paid the amount");
            require(
                token.balanceOf(address(orgs[1])) == senderBefore + deposit - amount,
                "sender refunded the rest"
            );
            require(escrow.totalLocked() == 0, "nothing left locked");
            require(escrow.getPallet(1).status == CircularPackEscrow.PalletStatus.Retired, "retired");
        }
        require(token.balanceOf(address(orgs[2])) == receiverBefore, "the receiver is never charged");
        _checkInvariants();
    }

    // ---------------------------------------------------------------- Actions

    function _randomAction(uint256 seed) private {
        uint256 kind = seed % 10;
        uint256 a = seed >> 8;
        uint256 b = seed >> 72;
        uint256 c = seed >> 136;
        bool rightCaller = (seed >> 200) % 4 != 0;

        if (kind <= 2) {
            uint256 palletId = (a % PALLETS) + 1;
            address custodian = escrow.getPallet(palletId).custodian;
            Actor caller = rightCaller ? Actor(custodian) : _anyActor(b);
            address to = address(orgs[c % ORGS]);
            bool ok = caller.createTransfer(palletId, to);
            if (address(caller) != custodian || to == custodian) {
                require(!ok, "only the custodian creates a transfer, and not to itself");
            }
            _count(ok);
            if (ok) created++;
        } else if (kind <= 5) {
            uint256 transferId = _anyTransfer(a);
            if (transferId == 0) return;
            address receiver = escrow.getTransfer(transferId).receiver;
            Actor caller = rightCaller ? Actor(receiver) : _anyActor(b);
            bool ok = caller.accept(transferId);
            if (address(caller) != receiver) require(!ok, "only the receiver accepts");
            _count(ok);
            if (ok) accepted++;
        } else if (kind == 6) {
            uint256 transferId = _anyTransfer(a);
            if (transferId == 0) return;
            address sender = escrow.getTransfer(transferId).sender;
            Actor caller = rightCaller ? Actor(sender) : _anyActor(b);
            bool ok = caller.cancel(transferId);
            if (address(caller) != sender) require(!ok, "only the sender cancels");
            _count(ok);
            if (ok) cancelled++;
        } else if (kind == 7) {
            uint256 transferId = _anyTransfer(a);
            if (transferId == 0) return;
            address receiver = escrow.getTransfer(transferId).receiver;
            Actor caller = rightCaller ? Actor(receiver) : _anyActor(b);
            bool ok = caller.dispute(transferId, uint8(c % 2));
            if (address(caller) != receiver) require(!ok, "only the receiver disputes");
            _count(ok);
            if (ok) disputed++;
        } else {
            uint256 count = escrow.disputeCount();
            if (count == 0) return;
            uint256 disputeId = (a % count) + 1;
            Actor caller = rightCaller ? resolver : _anyActor(b);
            // 0, 5, 10 or 11 tokens: within, at and above the deposit.
            uint256 amount = [uint256(0), 5 ether, 10 ether, 11 ether][c % 4];
            uint8 outcome = uint8((c >> 8) % 3);
            bool ok = caller.resolve(disputeId, outcome, amount);
            if (address(caller) != address(resolver)) require(!ok, "only the Resolver resolves");
            _count(ok);
            if (ok) resolvedWith[outcome]++;
        }
    }

    function _count(bool ok) private {
        if (!ok) rejected++;
    }

    function _anyActor(uint256 seed) private view returns (Actor) {
        uint256 pick = seed % 5;
        if (pick < ORGS) return orgs[pick];
        return pick == 3 ? resolver : outsider;
    }

    function _anyTransfer(uint256 seed) private view returns (uint256) {
        uint256 count = escrow.transferCount();
        return count == 0 ? 0 : (seed % count) + 1;
    }

    // -------------------------------------------------------------- Invariants

    function _checkInvariants() private view {
        uint256 locked = escrow.totalLocked();
        require(token.balanceOf(address(escrow)) == locked, "contract balance equals totalLocked");

        uint256 lockedByOrgs = 0;
        uint256 wallets = 0;
        for (uint256 i = 0; i < ORGS; i++) {
            lockedByOrgs += escrow.lockedBy(address(orgs[i]));
            wallets += token.balanceOf(address(orgs[i]));
        }
        require(lockedByOrgs == locked, "sum of lockedBy equals totalLocked");
        require(wallets + locked == SUPPLY, "tokens are neither created nor lost");
        require(escrow.lockedBy(address(resolver)) == 0, "the Resolver never has a deposit");
        require(token.balanceOf(address(resolver)) == 0, "the Resolver never receives tokens");
        require(token.balanceOf(address(outsider)) == 0, "an outsider never receives tokens");

        uint256 deposits = 0;
        for (uint256 id = 1; id <= PALLETS; id++) {
            deposits += _checkPallet(id);
        }
        require(deposits == locked, "sum of pallet deposits equals totalLocked");

        uint256 transfers = escrow.transferCount();
        for (uint256 id = 1; id <= transfers; id++) {
            _checkTransfer(id);
        }
    }

    function _checkPallet(uint256 id) private view returns (uint256) {
        CircularPackEscrow.Pallet memory pallet = escrow.getPallet(id);
        uint256 activeId = escrow.activeTransferOf(id);

        require(pallet.owner == originalOwner[id], "ownership never changes");
        if (pallet.custodian == pallet.owner) {
            require(pallet.depositAmount == 0, "the owner never has a deposit locked");
            require(pallet.depositor == address(0), "no depositor without a deposit");
        } else {
            require(pallet.depositAmount == escrow.DEPOSIT_AMOUNT(), "a non-owner custodian has a deposit");
            require(pallet.depositor == pallet.custodian, "the custodian is the depositor");
        }

        CircularPackEscrow.PalletStatus status = pallet.status;
        if (status == CircularPackEscrow.PalletStatus.AtOwner) {
            require(pallet.custodian == pallet.owner && activeId == 0, "AtOwner");
        } else if (status == CircularPackEscrow.PalletStatus.Held) {
            require(pallet.custodian != pallet.owner && activeId == 0, "Held");
        } else if (status == CircularPackEscrow.PalletStatus.Retired) {
            require(pallet.custodian == pallet.owner && activeId == 0, "Retired");
        } else {
            require(activeId != 0, "a pallet in transfer or disputed has an active transfer");
            CircularPackEscrow.Transfer memory active = escrow.getTransfer(activeId);
            require(active.palletId == id, "the active transfer is about this pallet");
            require(active.sender == pallet.custodian, "the sender is still the custodian");
            require(
                status == CircularPackEscrow.PalletStatus.InTransfer
                    ? active.status == CircularPackEscrow.TransferStatus.Pending
                    : active.status == CircularPackEscrow.TransferStatus.Disputed,
                "pallet and transfer status agree"
            );
        }
        return pallet.depositAmount;
    }

    function _checkTransfer(uint256 id) private view {
        CircularPackEscrow.Transfer memory transfer = escrow.getTransfer(id);
        bool active = transfer.status == CircularPackEscrow.TransferStatus.Pending ||
            transfer.status == CircularPackEscrow.TransferStatus.Disputed;
        require(
            active == (escrow.activeTransferOf(transfer.palletId) == id),
            "a transfer is active exactly when it is its pallet's active transfer"
        );

        uint256 disputeId = escrow.disputeOfTransfer(id);
        bool openDispute = disputeId != 0 &&
            escrow.getDispute(disputeId).status == CircularPackEscrow.DisputeStatus.Open;
        require(
            openDispute == (transfer.status == CircularPackEscrow.TransferStatus.Disputed),
            "a transfer is Disputed exactly when its latest dispute is open"
        );
    }
}
