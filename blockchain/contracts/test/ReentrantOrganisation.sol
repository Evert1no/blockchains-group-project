// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {CircularPackEscrow} from "../CircularPackEscrow.sol";
import {HookToken, ITokenHookReceiver} from "./HookToken.sol";

contract ReentrantOrganisation is ITokenHookReceiver {
    enum Mode {
        Off,
        /// Try to re-enter, but catch the failure so that the refund goes through.
        Swallow,
        /// Try to re-enter and let the failure propagate.
        Propagate
    }

    CircularPackEscrow public immutable escrow;
    HookToken public immutable token;

    Mode public mode;
    uint256 public targetTransferId;
    uint256 public watchedPalletId;

    /// What happened during the last callback.
    uint256 public attempts;
    bool public reentrySucceeded;
    bytes4 public lastErrorSelector;

    /// The escrow's state as seen from inside the callback.
    address public seenCustodian;
    address public seenDepositor;
    uint256 public seenLockedByThis;
    uint256 public seenTotalLocked;
    uint256 public seenEscrowBalance;

    constructor(CircularPackEscrow escrow_, HookToken token_) {
        escrow = escrow_;
        token = token_;
        token_.enableHook();
        token_.approve(address(escrow_), type(uint256).max);
    }

    // ------------------------------------------ Ordinary organisation actions

    function createTransfer(uint256 palletId, address to) external returns (uint256) {
        return escrow.createTransfer(palletId, to, bytes32("ATTACK"));
    }

    function accept(uint256 transferId) external {
        escrow.acceptTransfer(transferId);
    }

    // ------------------------------------------------------------- The attack

    function arm(Mode mode_, uint256 targetTransferId_, uint256 watchedPalletId_) external {
        mode = mode_;
        targetTransferId = targetTransferId_;
        watchedPalletId = watchedPalletId_;
    }

    function onTokensReceived(address, uint256) external {
        require(msg.sender == address(token), "only the token");
        if (mode == Mode.Off) return;

        attempts++;
        CircularPackEscrow.Pallet memory pallet = escrow.getPallet(watchedPalletId);
        seenCustodian = pallet.custodian;
        seenDepositor = pallet.depositor;
        seenLockedByThis = escrow.lockedBy(address(this));
        seenTotalLocked = escrow.totalLocked();
        seenEscrowBalance = token.balanceOf(address(escrow));

        if (mode == Mode.Propagate) {
            escrow.acceptTransfer(targetTransferId);
            reentrySucceeded = true;
            return;
        }
        try escrow.acceptTransfer(targetTransferId) {
            reentrySucceeded = true;
        } catch (bytes memory reason) {
            lastErrorSelector = bytes4(reason);
        }
    }
}
