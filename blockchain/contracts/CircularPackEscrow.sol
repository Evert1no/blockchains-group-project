// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CircularPackEscrow
/// @notice Tracks custody of reusable pallets between organisations and holds
///         a token deposit while a pallet is held by a non-owner.
/// @dev SCAFFOLD ONLY. Types, roles and storage layout are in place; the
///      business functions from specification Section 6.1 are not implemented yet.
contract CircularPackEscrow is AccessControl, ReentrancyGuard {
    // ---------------------------------------------------------------- Types

    enum PalletStatus {
        AtOwner,
        Held,
        InTransfer,
        Disputed,
        Retired
    }

    enum TransferStatus {
        Pending,
        Accepted,
        Cancelled,
        Disputed
    }

    enum DisputeReason {
        Missing,
        Damaged
    }

    enum DisputeStatus {
        Open,
        Resolved
    }

    enum Outcome {
        ReturnToSender,
        Reopen,
        ForfeitToOwner
    }

    struct Organisation {
        bool registered;
        string name;
    }

    struct Pallet {
        uint256 id;
        string packagingType;
        address owner;
        address custodian;
        PalletStatus status;
        address depositor;
        uint256 depositAmount;
    }

    struct Transfer {
        uint256 id;
        uint256 palletId;
        address sender;
        address receiver;
        bytes32 shipmentId;
        TransferStatus status;
        uint64 createdAt;
    }

    struct Dispute {
        uint256 id;
        uint256 palletId;
        uint256 transferId;
        address reporter;
        DisputeReason reason;
        bytes32 evidenceHash;
        DisputeStatus status;
        Outcome outcome;
        uint256 amountToOwner;
    }

    // ------------------------------------------------------------ Constants

    bytes32 public constant RESOLVER_ROLE = keccak256("RESOLVER_ROLE");

    /// @notice Deposit per pallet held by a non-owner: 10 tokens with 18 decimals.
    uint256 public constant DEPOSIT_AMOUNT = 10 * 10 ** 18;

    string public constant PACKAGING_TYPE = "EPAL 1 Euro pallet (1200 x 800 mm)";

    // -------------------------------------------------------------- Storage

    IERC20 public immutable token;

    /// @notice Sum of all deposits currently held by this contract.
    uint256 public totalLocked;

    /// @notice Deposits currently locked per organisation.
    mapping(address org => uint256 amount) public lockedBy;

    mapping(address org => Organisation) internal _organisations;
    address[] internal _organisationList;

    mapping(uint256 palletId => Pallet) internal _pallets;
    uint256[] internal _palletIds;

    /// @dev Transfer and dispute IDs start at 1; 0 means "none".
    mapping(uint256 transferId => Transfer) internal _transfers;
    uint256 public transferCount;

    mapping(uint256 disputeId => Dispute) internal _disputes;
    uint256 public disputeCount;

    /// @notice The Pending or Disputed transfer of a pallet, or 0 if there is none.
    mapping(uint256 palletId => uint256 transferId) public activeTransferOf;

    /// @notice The latest dispute opened on a transfer, or 0 if there is none.
    mapping(uint256 transferId => uint256 disputeId) public disputeOfTransfer;

    // ---------------------------------------------------------- Constructor

    constructor(IERC20 token_) {
        token = token_;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // TODO (plan step 3): registerOrganisation, registerPallet, createTransfer,
    //   acceptTransfer, acceptTransfers, cancelTransfer, views, events, errors.
    // TODO (plan step 5): openDispute, resolveDispute.
}
